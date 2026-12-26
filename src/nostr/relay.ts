import type { EventTemplate, Filter, NostrEvent } from './types.ts';
import { isEventShape } from './types.ts';

export type RelayStatus = 'idle' | 'connecting' | 'open' | 'waiting';
export interface PublishResult {
  url: string;
  ok: boolean;
  message: string;
  /** False when the relay answered and refused for good; true when trying again may help. */
  retry: boolean;
}
export interface RelaySub {
  close(): void;
  /** The relay has sent everything it had and is still sending what is new. */
  standing(): boolean;
}
/** What a relay sent when it was asked again. */
export interface Replay {
  /** The question, without the time below. */
  filters: Filter[];
  /** Asked only for what came since. Undefined when everything was asked for. */
  since?: number;
  count: number;
  /** Time of the oldest event among them. There may be more below it: relays cap one answer. */
  oldest: number;
}
interface SubState {
  filters: Filter[];
  onevent(e: NostrEvent): void;
  oneose(answered: boolean): void;
  /** The relay finished answering again: after a reconnect, or later than we were willing to wait. */
  onagain?(replay: Replay): void;
  /** The caller has been told that the stored events are in, or that they will not come. */
  eosed: boolean;
  /** The relay really said so, at least once. */
  complete: boolean;
  /** It said so for the request that is open now. */
  standing: boolean;
  sent: boolean;
  newest: number;
  /** The answer to the request that is open now. */
  answer: Omit<Replay, 'filters'>;
  timer?: ReturnType<typeof setTimeout>;
  /** Times the relay closed this in a row, and when it was last asked. */
  closes: number;
  sentAt: number;
  reopen?: ReturnType<typeof setTimeout>;
  /** Already asked again after signing in. */
  authed?: boolean;
}
export interface RelayOptions {
  /** Answers NIP-42 challenges. Only called when a relay insists. */
  auth?: (url: string, template: EventTemplate) => Promise<NostrEvent | null>;
  /** False when signing in now would tell the relay that this event and the current account belong together. */
  mayAuth?: (event: NostrEvent) => boolean;
  onstatus?: () => void;
  /** Just before a socket opens. */
  onconnect?: () => void;
  /** This relay turned out to be of use (true), or unreachable or closed to us (false). */
  onverdict?: (good: boolean) => void;
  WebSocketImpl?: typeof WebSocket;
  baseDelay?: number;
  maxDelay?: number;
  idleMs?: number;
  eoseMs?: number;
  okMs?: number;
}

const MAX_SUBS = 18;
/** A connection that lasts this long is a good one, even if nothing came over it. */
const STEADY = 30000;
/** One that ends sooner than this was not worth opening. */
const BRIEF = 10000;
/** Reasons that will not change by asking again. */
const REFUSED = /^(blocked|restricted|unsupported|invalid|pow|mute)/;
/** Envelopes carry a time up to two days in the past, and may have waited on a phone for days before that. */
export const WRAP_OVERLAP = 14 * 86400;
/** The relay does not serve us at all, as opposed to not liking one question. */
const CLOSED_TO_US = /^(auth-required|restricted)|\b(payment|paid|subscription required|whitelist|allowlist|not authorized|unauthorized)\b/i;
const TERMINAL = /^(blocked|invalid|pow|restricted|duplicate|mute)/;

/** One relay connection: opens on demand, reconnects with jittered backoff, replays live subscriptions. */
export class Relay {
  status: RelayStatus = 'idle';
  /** Consecutive failures, used for backoff and for ranking relays. */
  failures = 0;
  /** It answers, but not to us: sign-in or payment is required. */
  refused = false;
  /** Since when nobody uses this connection, or 0. */
  idleSince = 0;
  /** It has been of use in this session, so it exists and lets us in. */
  private everOpen = false;
  /** The connection that is open now has been of use. */
  private proven = false;
  private openedAt = 0;
  /** Connections in a row that ended a moment after they began. */
  private short = 0;
  private provenTimer?: ReturnType<typeof setTimeout>;
  private ws?: WebSocket;
  private subs = new Map<string, SubState>();
  private waitingSubs: string[] = [];
  private pending = new Map<string, { event: NostrEvent; done(r: PublishResult): void; timer: ReturnType<typeof setTimeout>; authed: boolean }>();
  private reconnectTimer?: ReturnType<typeof setTimeout>;
  private idleTimer?: ReturnType<typeof setTimeout>;
  private connectTimer?: ReturnType<typeof setTimeout>;
  private challenge?: string;
  private authing?: Promise<boolean>;
  private n = 0;
  private closed = false;

  constructor(
    readonly url: string,
    private readonly opts: RelayOptions = {},
  ) {}

  subscribe(filters: Filter[], handlers: { onevent(e: NostrEvent): void; oneose(answered: boolean): void; onagain?(replay: Replay): void }): RelaySub {
    const id = `s${++this.n}`;
    const s: SubState = { filters, ...handlers, eosed: false, complete: false, standing: false, sent: false, newest: 0, answer: { count: 0, oldest: Infinity }, closes: 0, sentAt: 0 };
    this.subs.set(id, s);
    // A silent relay must not hold up a screen.
    s.timer = setTimeout(() => this.eose(s, false), this.opts.eoseMs ?? 6000);
    this.touch();
    this.request(id, s);
    return {
      close: () => {
        if (!this.subs.delete(id)) return;
        clearTimeout(s.timer);
        clearTimeout(s.reopen);
        if (s.sent) this.send(['CLOSE', id]);
        else this.waitingSubs = this.waitingSubs.filter((x) => x !== id);
        this.drain();
        this.touch();
      },
      standing: () => s.standing && this.status === 'open',
    };
  }

  publish(event: NostrEvent): Promise<PublishResult> {
    this.pending.get(event.id)?.done({ url: this.url, ok: false, message: 'superseded', retry: true });
    return new Promise((resolve) => {
      const done = (r: PublishResult) => {
        clearTimeout(timer);
        this.pending.delete(event.id);
        this.touch();
        resolve(r);
      };
      const timer = setTimeout(
        () => done({ url: this.url, ok: false, message: 'no answer', retry: true }),
        this.opts.okMs ?? 10000,
      );
      this.pending.set(event.id, { event, done, timer, authed: false });
      this.touch();
      if (this.status === 'open') this.send(['EVENT', event]);
      else this.connect();
    });
  }

  /** Skip the backoff wait: called when the network (`force`) or the app comes back. */
  wake(force = false) {
    if (this.status !== 'waiting' || (!force && !this.everOpen && this.failures > 2)) return;
    clearTimeout(this.reconnectTimer);
    this.setStatus('idle');
    this.connect();
  }
  /**
   * After a phone sleeps, a socket can look open and be dead. Reopen it; subscriptions replay
   * from the newest event seen.
   */
  refresh() {
    if (this.status === 'open' && (this.subs.size || this.pending.size)) {
      // Not waiting for the goodbye: a dead socket takes its time to answer.
      const { ws } = this;
      this.ws = undefined;
      ws?.close();
      this.dropped(true);
    }
    this.wake(true);
  }

  /** Gives up the socket when nobody uses it. Returns whether there was one to give up. */
  release(): boolean {
    if (!this.idleSince || this.status !== 'open') return false;
    const { ws } = this;
    this.ws = undefined;
    ws?.close();
    this.dropped(true);
    return true;
  }

  /** Drops a connection that is signed in, or signing in, as someone. What is still wanted opens a clean one. */
  signOut() {
    if (!this.authing) return;
    const { ws } = this;
    this.ws = undefined;
    ws?.close();
    this.failures = 0;
    this.dropped(true);
  }

  destroy() {
    this.closed = true;
    for (const t of [this.reconnectTimer, this.idleTimer, this.connectTimer, this.provenTimer]) clearTimeout(t);
    for (const s of this.subs.values()) {
      clearTimeout(s.timer);
      clearTimeout(s.reopen);
    }
    this.subs.clear();
    for (const p of [...this.pending.values()]) p.done({ url: this.url, ok: false, message: 'closed', retry: true });
    this.ws?.close();
    this.setStatus('idle');
  }

  private setStatus(s: RelayStatus) {
    if (this.status === s) return;
    this.status = s;
    this.opts.onstatus?.();
  }

  private request(id: string, s: SubState) {
    if (this.status !== 'open') {
      this.connect();
      return;
    }
    const active = [...this.subs.values()].filter((x) => x.sent).length;
    if (active >= MAX_SUBS) {
      this.waitingSubs.push(id);
      return;
    }
    clearTimeout(s.reopen);
    s.sent = true;
    s.standing = false;
    s.sentAt = Date.now();
    // On reconnect only ask for what was missed, with a little overlap for late arrivals.
    // "After the newest" would skip private messages: their time is not when they arrived.
    const overlap = (f: Filter) => (!f.kinds || f.kinds.includes(1059) ? WRAP_OVERLAP : 60);
    const since = s.complete && s.newest ? s.newest : undefined;
    s.answer = { count: 0, oldest: Infinity, ...(since === undefined ? {} : { since: since - Math.max(...s.filters.map(overlap)) }) };
    const filters = since ? s.filters.map((f) => ({ ...f, since: Math.max(f.since ?? 0, since - overlap(f)) })) : s.filters;
    this.send(['REQ', id, ...filters]);
  }
  private drain() {
    const id = this.status === 'open' ? this.waitingSubs.shift() : undefined;
    const s = id && this.subs.get(id);
    if (id && s) this.request(id, s);
  }

  private connect() {
    if (this.closed || this.status !== 'idle') return;
    this.opts.onconnect?.();
    this.setStatus('connecting');
    let ws: WebSocket;
    try {
      ws = new (this.opts.WebSocketImpl ?? WebSocket)(this.url);
    } catch {
      this.dropped();
      return;
    }
    this.ws = ws;
    this.connectTimer = setTimeout(() => ws.close(), 8000);
    ws.onopen = () => {
      if (ws !== this.ws) return;
      clearTimeout(this.connectTimer);
      // Letting us in is not yet an answer: some hang up at once, every time.
      this.openedAt = Date.now();
      this.provenTimer = setTimeout(() => this.prove(), STEADY);
      this.setStatus('open');
      this.waitingSubs = [];
      for (const [id, s] of this.subs) this.request(id, s);
      for (const p of this.pending.values()) this.send(['EVENT', p.event]);
    };
    ws.onmessage = (m) => {
      if (ws === this.ws && typeof m.data === 'string') this.receive(m.data);
    };
    ws.onclose = () => {
      if (ws === this.ws) this.dropped();
    };
    ws.onerror = () => undefined;
  }

  private prove() {
    if (this.proven) return;
    clearTimeout(this.provenTimer);
    this.proven = this.everOpen = true;
    this.failures = 0;
  }

  private dropped(onPurpose = false) {
    clearTimeout(this.connectTimer);
    clearTimeout(this.provenTimer);
    const fine = onPurpose || (this.status === 'open' && this.proven);
    if (!onPurpose) this.short = fine && Date.now() - this.openedAt < BRIEF ? this.short + 1 : 0;
    this.proven = false;
    this.ws = undefined;
    this.challenge = undefined;
    this.authing = undefined;
    for (const s of this.subs.values()) {
      s.sent = s.standing = s.authed = false;
      clearTimeout(s.reopen);
    }
    for (const p of [...this.pending.values()]) {
      // An answer to a challenge is worthless on the next connection.
      if (p.event.kind === 22242) p.done({ url: this.url, ok: false, message: 'closed', retry: true });
      else p.authed = false;
    }
    if (this.closed) return;
    if (!fine) {
      this.failures++;
      // One that worked today is more likely out of reach for a while, as after a night in a pocket.
      if (this.failures > (this.everOpen ? 3 : 1)) this.opts.onverdict?.(false);
      // Unreachable: let screens carry on with what the other relays return.
      for (const s of this.subs.values()) this.eose(s, false);
    }
    if (!this.subs.size && !this.pending.size) {
      this.setStatus('idle');
      return;
    }
    const base = this.opts.baseDelay ?? 1000;
    const delay = onPurpose ? Math.min(base, 150) : this.backoff(base);
    this.setStatus('waiting');
    this.reconnectTimer = setTimeout(() => {
      this.setStatus('idle');
      if (this.subs.size || this.pending.size) this.connect();
    }, delay * (0.6 + Math.random() * 0.8));
  }

  /** A relay that has never let us in is asked ever more rarely: each attempt costs battery and a line in the browser's log. */
  private backoff(base: number) {
    const n = Math.max(0, this.failures - 1, Math.min(6, this.short - 1));
    return this.everOpen ? Math.min(this.opts.maxDelay ?? 60000, base * 2 ** n) : Math.min(this.opts.maxDelay ?? 600000, base * 2 * 4 ** n);
  }

  /** Close connections nobody is using. */
  private touch() {
    clearTimeout(this.idleTimer);
    this.idleSince = 0;
    if (this.subs.size || this.pending.size) return;
    this.idleSince = Date.now();
    this.idleTimer = setTimeout(() => {
      if (this.subs.size || this.pending.size) return;
      if (this.status === 'waiting') {
        clearTimeout(this.reconnectTimer);
        this.setStatus('idle');
      }
      if (!this.release()) this.ws?.close();
    }, this.opts.idleMs ?? 30000);
  }

  private send(msg: unknown[]) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(msg));
  }
  private eose(s: SubState, answered: boolean) {
    clearTimeout(s.timer);
    if (s.eosed) return;
    s.eosed = true;
    s.oneose(answered);
  }

  private receive(data: string) {
    let m: unknown;
    try {
      m = JSON.parse(data);
    } catch {
      return;
    }
    if (!Array.isArray(m)) return;
    const [type, a, b, c] = m as unknown[];
    switch (type) {
      case 'EVENT': {
        const s = this.subs.get(String(a));
        if (!s || !isEventShape(b)) return;
        this.prove();
        s.answer.count++;
        s.answer.oldest = Math.min(s.answer.oldest, b.created_at);
        // A relay cannot push the replay window into the future.
        if (b.created_at > s.newest && b.created_at < Date.now() / 1000 + 60) s.newest = b.created_at;
        s.onevent(b);
        return;
      }
      case 'EOSE': {
        const s = this.subs.get(String(a));
        if (!s) return;
        this.prove();
        s.complete = s.standing = true;
        this.opts.onverdict?.(true);
        this.refused = false;
        if (s.eosed) s.onagain?.({ filters: s.filters, ...s.answer });
        else this.eose(s, true);
        return;
      }
      case 'OK': {
        this.prove();
        const p = this.pending.get(String(a));
        if (!p) return;
        const message = typeof c === 'string' ? c : '';
        if (b !== true && message.startsWith('auth-required') && !p.authed) {
          if (this.opts.mayAuth?.(p.event) === false) {
            p.done({ url: this.url, ok: false, message, retry: true });
            return;
          }
          p.authed = true;
          const { ws } = this;
          void this.authenticate().then((ok) => {
            // Everything still pending is sent again on the next connection.
            if (ws !== this.ws) return;
            if (ok) this.send(['EVENT', p.event]);
            else p.done({ url: this.url, ok: false, message, retry: false });
          });
          return;
        }
        const ok = b === true || message.startsWith('duplicate');
        p.done({ url: this.url, ok, message, retry: !ok && !TERMINAL.test(message) });
        return;
      }
      case 'CLOSED': {
        const id = String(a);
        const s = this.subs.get(id);
        if (!s) return;
        s.sent = s.standing = false;
        const reason = typeof b === 'string' ? b : '';
        const closed = () => {
          if (!CLOSED_TO_US.test(reason)) return;
          this.refused = true;
          this.opts.onverdict?.(false);
        };
        if (reason.startsWith('auth-required')) {
          const { ws } = this;
          // Asked before and still not good enough.
          if (s.authed) {
            closed();
            this.eose(s, false);
          } else
            void this.authenticate().then((ok) => {
              if (ws !== this.ws) return;
              s.authed = true;
              if (ok && this.subs.has(id)) this.request(id, s);
              else {
                if (!ok) closed();
                this.eose(s, false);
              }
            });
        } else {
          closed();
          this.eose(s, false);
          if (!REFUSED.test(reason)) this.reopen(id, s);
        }
        this.drain();
        return;
      }
      case 'AUTH':
        if (typeof a === 'string') this.challenge = a;
        return;
    }
  }

  /** Relays close idle or busy subscriptions. Without asking again, the feed would stop in silence. */
  private reopen(id: string, s: SubState) {
    if (!this.subs.has(id)) return;
    if (Date.now() - s.sentAt > 60000) s.closes = 0;
    const delay = Math.min(300000, (this.opts.baseDelay ?? 1000) * 2 ** Math.min(12, ++s.closes));
    clearTimeout(s.reopen);
    s.reopen = setTimeout(() => {
      if (this.subs.has(id) && !s.sent && this.status === 'open') this.request(id, s);
    }, delay * (0.8 + Math.random() * 0.4));
  }

  private authenticate(): Promise<boolean> {
    if (this.authing) return this.authing;
    const attempt = this.signIn().then((ok) => {
      // A failed attempt must not stand in for the next one.
      if (!ok && this.authing === attempt) this.authing = undefined;
      return ok;
    });
    return (this.authing = attempt);
  }
  private signIn(): Promise<boolean> {
    return (async () => {
      const { challenge, ws } = this;
      if (!challenge || !this.opts.auth) return false;
      const event = await this.opts
        .auth(this.url, {
          kind: 22242,
          created_at: Math.floor(Date.now() / 1000),
          tags: [['relay', this.url], ['challenge', challenge]],
          content: '',
        })
        .catch(() => null);
      // Signing can take a while; the connection may be another one by now.
      if (!event || ws !== this.ws) return false;
      return new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => {
          this.pending.delete(event.id);
          resolve(false);
        }, 5000);
        this.pending.set(event.id, {
          event,
          timer,
          authed: true,
          done: (r) => {
            clearTimeout(timer);
            this.pending.delete(event.id);
            resolve(r.ok);
          },
        });
        this.send(['AUTH', event]);
      });
    })();
  }
}
