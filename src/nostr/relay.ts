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
}
interface SubState {
  filters: Filter[];
  onevent(e: NostrEvent): void;
  oneose(answered: boolean): void;
  eosed: boolean;
  sent: boolean;
  newest: number;
  timer?: ReturnType<typeof setTimeout>;
}
export interface RelayOptions {
  /** Answers NIP-42 challenges. Only called when a relay insists. */
  auth?: (url: string, template: EventTemplate) => Promise<NostrEvent | null>;
  onstatus?: () => void;
  WebSocketImpl?: typeof WebSocket;
  baseDelay?: number;
  maxDelay?: number;
  idleMs?: number;
  eoseMs?: number;
  okMs?: number;
}

const MAX_SUBS = 18;
const TERMINAL = /^(blocked|invalid|pow|restricted|duplicate|mute)/;

/** One relay connection: opens on demand, reconnects with jittered backoff, replays live subscriptions. */
export class Relay {
  status: RelayStatus = 'idle';
  /** Consecutive failures, used for backoff and for ranking relays. */
  failures = 0;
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

  subscribe(filters: Filter[], handlers: { onevent(e: NostrEvent): void; oneose(answered: boolean): void }): RelaySub {
    const id = `s${++this.n}`;
    const s: SubState = { filters, ...handlers, eosed: false, sent: false, newest: 0 };
    this.subs.set(id, s);
    // A silent relay must not hold up a screen.
    s.timer = setTimeout(() => this.eose(s, false), this.opts.eoseMs ?? 6000);
    this.touch();
    this.request(id, s);
    return {
      close: () => {
        if (!this.subs.delete(id)) return;
        clearTimeout(s.timer);
        if (s.sent) this.send(['CLOSE', id]);
        else this.waitingSubs = this.waitingSubs.filter((x) => x !== id);
        this.drain();
        this.touch();
      },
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

  /** Skip the backoff wait: called when the network or the app comes back. */
  wake() {
    if (this.status !== 'waiting') return;
    clearTimeout(this.reconnectTimer);
    this.setStatus('idle');
    this.connect();
  }
  /**
   * After a phone sleeps, a socket can look open and be dead. Reopen it; subscriptions replay
   * from the newest event seen.
   */
  refresh() {
    if (this.status === 'open' && (this.subs.size || this.pending.size)) this.ws?.close();
    this.wake();
  }

  destroy() {
    this.closed = true;
    for (const t of [this.reconnectTimer, this.idleTimer, this.connectTimer]) clearTimeout(t);
    for (const s of this.subs.values()) clearTimeout(s.timer);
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
    s.sent = true;
    // On reconnect only ask for what was missed, with a little overlap for late arrivals.
    // Gift wraps carry a time up to two days in the past, so "after the newest" would skip new ones.
    const overlap = (f: Filter) => (!f.kinds || f.kinds.includes(1059) ? 172800 + 3600 : 60);
    const filters = s.eosed && s.newest ? s.filters.map((f) => ({ ...f, since: Math.max(f.since ?? 0, s.newest - overlap(f)) })) : s.filters;
    this.send(['REQ', id, ...filters]);
  }
  private drain() {
    const id = this.status === 'open' ? this.waitingSubs.shift() : undefined;
    const s = id && this.subs.get(id);
    if (id && s) this.request(id, s);
  }

  private connect() {
    if (this.closed || this.status !== 'idle') return;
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
      this.failures = 0;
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

  private dropped() {
    clearTimeout(this.connectTimer);
    const wasOpen = this.status === 'open';
    this.ws = undefined;
    this.challenge = undefined;
    this.authing = undefined;
    for (const s of this.subs.values()) s.sent = false;
    if (this.closed) return;
    if (!wasOpen) {
      this.failures++;
      // Unreachable: let screens carry on with what the other relays return.
      for (const s of this.subs.values()) this.eose(s, false);
    }
    if (!this.subs.size && !this.pending.size) {
      this.setStatus('idle');
      return;
    }
    const base = this.opts.baseDelay ?? 1000;
    const delay = Math.min(this.opts.maxDelay ?? 60000, base * 2 ** Math.max(0, this.failures - 1));
    this.setStatus('waiting');
    this.reconnectTimer = setTimeout(() => {
      this.setStatus('idle');
      if (this.subs.size || this.pending.size) this.connect();
    }, delay * (0.6 + Math.random() * 0.8));
  }

  /** Close connections nobody is using. */
  private touch() {
    clearTimeout(this.idleTimer);
    if (this.subs.size || this.pending.size) return;
    this.idleTimer = setTimeout(() => {
      if (this.subs.size || this.pending.size) return;
      if (this.status === 'waiting') {
        clearTimeout(this.reconnectTimer);
        this.setStatus('idle');
      }
      this.ws?.close();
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
        // A relay cannot push the replay window into the future.
        if (b.created_at > s.newest && b.created_at < Date.now() / 1000 + 60) s.newest = b.created_at;
        s.onevent(b);
        return;
      }
      case 'EOSE': {
        const s = this.subs.get(String(a));
        if (s) this.eose(s, true);
        return;
      }
      case 'OK': {
        const p = this.pending.get(String(a));
        if (!p) return;
        const message = typeof c === 'string' ? c : '';
        if (b !== true && message.startsWith('auth-required') && !p.authed) {
          p.authed = true;
          void this.authenticate().then((ok) => {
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
        s.sent = false;
        if (typeof b === 'string' && b.startsWith('auth-required')) {
          void this.authenticate().then((ok) => {
            if (ok && this.subs.has(id)) this.request(id, s);
            else this.eose(s, false);
          });
        } else this.eose(s, false);
        this.drain();
        return;
      }
      case 'AUTH':
        if (typeof a === 'string') this.challenge = a;
        return;
    }
  }

  private authenticate(): Promise<boolean> {
    return (this.authing ??= (async () => {
      const { challenge } = this;
      if (!challenge || !this.opts.auth) return false;
      const event = await this.opts
        .auth(this.url, {
          kind: 22242,
          created_at: Math.floor(Date.now() / 1000),
          tags: [['relay', this.url], ['challenge', challenge]],
          content: '',
        })
        .catch(() => null);
      if (!event) return false;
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
    })());
  }
}
