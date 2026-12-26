import type { NostrEvent } from 'nostr-tools/pure';
import { verifyEvent } from 'nostr-tools/pure';
import { WebSocket } from 'ws';

export interface Filter {
  kinds?: number[];
  authors?: string[];
  ids?: string[];
  '#p'?: string[];
  since?: number;
  limit?: number;
}

/** Relay addresses come from strangers: encrypted, public names only. */
export function relayUrl(input: unknown, allowLocal = false): string | null {
  if (typeof input !== 'string' || input.length > 200) return null;
  try {
    const u = new URL(input.trim());
    if (allowLocal && u.protocol === 'ws:' && u.hostname === 'localhost') return u.href.replace(/\/$/, '');
    if (u.protocol !== 'wss:' || u.username || u.password || u.port || u.search || u.hash) return null;
    if (!/^[a-z0-9.-]+\.[a-z][a-z0-9-]+$/.test(u.hostname) || /\.(internal|local|localhost|flycast|onion)$/.test(u.hostname)) return null;
    return u.href.replace(/\/$/, '');
  } catch {
    return null;
  }
}

const PING_MS = 30000;
class Relay {
  state: 'connecting' | 'open' | 'waiting' = 'connecting';
  error = '';
  private ws?: WebSocket;
  private tries = 0;
  private closed = false;
  private timer?: ReturnType<typeof setTimeout>;
  private readonly asked = new Map<string, { onevent(e: unknown): void; done(): void }>();
  private n = 0;
  /** Why private messages cannot be read here. Empty when they can. */
  dmError = '';

  readonly url: string;
  private readonly onopen: (r: Relay) => void;
  private readonly onmessage: (r: Relay, type: string, sub: string, value: unknown) => void;

  constructor(url: string, onopen: (r: Relay) => void, onmessage: (r: Relay, type: string, sub: string, value: unknown) => void) {
    this.url = url;
    this.onopen = onopen;
    this.onmessage = onmessage;
    this.connect();
  }
  private connect() {
    this.state = 'connecting';
    const ws = (this.ws = new WebSocket(this.url, { handshakeTimeout: 10000, maxPayload: 1 << 20 }));
    let alive = true;
    const ping = setInterval(() => {
      if (!alive) return ws.terminate();
      alive = false;
      if (ws.readyState === 1) ws.ping();
    }, PING_MS);
    ws.on('pong', () => (alive = true));
    ws.on('open', () => {
      this.state = 'open';
      this.error = '';
      this.onopen(this);
    });
    ws.on('error', (e) => (this.error = e.message.slice(0, 120)));
    ws.on('message', (raw) => {
      alive = true;
      this.tries = 0;
      let m: unknown;
      try {
        m = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (!Array.isArray(m)) return;
      const asked = this.asked.get(String(m[1]));
      if (!asked) this.onmessage(this, String(m[0]), String(m[1]), m[2]);
      else if (m[0] === 'EVENT') asked.onevent(m[2]);
      else if (m[0] === 'EOSE' || m[0] === 'CLOSED') asked.done();
    });
    ws.on('close', () => {
      clearInterval(ping);
      for (const a of [...this.asked.values()]) a.done();
      if (this.closed) return;
      this.state = 'waiting';
      const wait = Math.min(2000 * 2 ** this.tries++, 600000);
      this.timer = setTimeout(() => this.connect(), wait * (0.7 + Math.random() * 0.6));
    });
  }
  send(m: unknown[]) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(m));
  }
  /** Everything stored that matches, or what has arrived when time is up. */
  ask(filter: Filter, onevent: (e: unknown) => void, ms: number): Promise<void> {
    if (this.state !== 'open') return Promise.resolve();
    const id = `q${++this.n}`;
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        if (this.asked.delete(id)) this.send(['CLOSE', id]);
        resolve();
      };
      const timer = setTimeout(done, ms);
      this.asked.set(id, { onevent, done });
      this.send(['REQ', id, filter]);
    });
  }
  close() {
    this.closed = true;
    clearTimeout(this.timer);
    this.ws?.on('error', () => undefined);
    this.ws?.terminate();
  }
}

const CHUNK = 200;
export const valid = (e: unknown): e is NostrEvent => {
  try {
    // Copied, because nostr-tools remembers a verdict on the object itself.
    return verifyEvent({ ...(e as NostrEvent) });
  } catch {
    return false;
  }
};

/** Who to listen for, by relay. Private messages are asked for on their own, because relays may refuse just those. */
export interface Plan {
  notes: Map<string, string[]>;
  messages: Map<string, string[]>;
}
export interface Listener {
  /** Notes are asked for from here on, in seconds. */
  since(): number;
  onnote(e: unknown): void;
  /** `old`: it was already there when the relay was asked. */
  onwrap(e: unknown, relay: string, old: boolean): void;
  /** Everything old has been handed over for these people. */
  oncaughtup(relay: string, people: string[]): void;
}
/** Envelopes carry a date of up to two days before they were sent, and may have waited a little for a connection. */
export const WRAP_AGE = 3 * 86400;

/** Keeps one connection to each relay and listens there for whoever reads from it. */
export class Relays {
  private readonly open = new Map<string, Relay>();
  private plan: Plan = { notes: new Map(), messages: new Map() };
  /** How many subscriptions of each sort a relay has. */
  private readonly subs = new Map<string, Record<'w' | 'd', number>>();
  /** Subscriptions still handing over what is old, with the people they are for. */
  private readonly catching = new Map<string, string[]>();
  private readonly to: Listener;

  constructor(to: Listener) {
    this.to = to;
  }

  watch(plan: Plan) {
    const old = this.plan;
    this.plan = plan;
    const urls = new Set([...plan.notes.keys(), ...plan.messages.keys()]);
    for (const [url, r] of this.open)
      if (!urls.has(url)) {
        r.close();
        this.open.delete(url);
        this.subs.delete(url);
      }
    for (const url of urls) {
      const r = this.open.get(url);
      if (!r) {
        this.open.set(
          url,
          new Relay(
            url,
            (x) => {
              this.subs.delete(url);
              this.listen(x, 'w');
              this.listen(x, 'd');
            },
            (x, type, sub, value) => this.take(x, type, sub, value),
          ),
        );
        continue;
      }
      if (plan.notes.get(url)?.join() !== old.notes.get(url)?.join()) this.listen(r, 'w');
      if (plan.messages.get(url)?.join() !== old.messages.get(url)?.join()) this.listen(r, 'd');
    }
  }
  private take(r: Relay, type: string, sub: string, value: unknown) {
    const wraps = sub.startsWith('d');
    const key = `${r.url} ${sub}`;
    if (type === 'EVENT') {
      if (wraps) this.to.onwrap(value, r.url, this.catching.has(key));
      else this.to.onnote(value);
    } else if (type === 'EOSE' && wraps) {
      const people = this.catching.get(key);
      this.catching.delete(key);
      if (people) this.to.oncaughtup(r.url, people);
    } else if (type === 'CLOSED') {
      const why = String(value ?? 'closed').slice(0, 120);
      if (wraps) r.dmError = why;
      else r.error = why;
    }
  }
  private listen(r: Relay, sort: 'w' | 'd') {
    if (r.state !== 'open') return;
    const people = (sort === 'w' ? this.plan.notes : this.plan.messages).get(r.url) ?? [];
    const subs = this.subs.get(r.url) ?? { w: 0, d: 0 };
    if (sort === 'd') r.dmError = '';
    let n = 0;
    for (; n * CHUNK < people.length; n++) {
      const some = people.slice(n * CHUNK, (n + 1) * CHUNK);
      if (sort === 'w') r.send(['REQ', `w${n}`, { kinds: [1, 6, 7, 16], '#p': some, since: this.to.since() }, { kinds: [10000], authors: some }]);
      else {
        this.catching.set(`${r.url} d${n}`, some);
        r.send(['REQ', `d${n}`, { kinds: [1059], '#p': some, since: Math.floor(Date.now() / 1000) - WRAP_AGE }]);
      }
    }
    for (let i = n; i < subs[sort]; i++) {
      r.send(['CLOSE', `${sort}${i}`]);
      this.catching.delete(`${r.url} ${sort}${i}`);
    }
    this.subs.set(r.url, { ...subs, [sort]: n });
  }
  /** Asks every open relay on the list and keeps the newest valid answer. */
  async latest(filter: Filter, urls: string[], ms = 4000): Promise<NostrEvent | undefined> {
    let best: NostrEvent | undefined;
    const wanted = (e: NostrEvent) => (!filter.ids || filter.ids.includes(e.id)) && (!filter.authors || filter.authors.includes(e.pubkey)) && (!filter.kinds || filter.kinds.includes(e.kind));
    await Promise.all(
      urls.map((u) =>
        this.open.get(u)?.ask({ ...filter, limit: 1 }, (e) => {
          if (valid(e) && wanted(e) && (!best || e.created_at > best.created_at)) best = e;
        }, ms),
      ),
    );
    return best;
  }
  status() {
    return [...this.open.values()].map((r) => ({ url: r.url, state: r.state, error: r.error, people: this.plan.notes.get(r.url)?.length ?? 0, messages: this.plan.messages.get(r.url)?.length ?? 0, dmError: r.dmError }));
  }
  /** Whether at least one of these relays shows private messages. */
  hears = (urls: string[]) => urls.some((u) => this.open.get(u)?.state === 'open' && !this.open.get(u)!.dmError);
  close() {
    for (const r of this.open.values()) r.close();
    this.open.clear();
  }
}
