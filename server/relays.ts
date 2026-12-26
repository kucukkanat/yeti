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

  readonly url: string;
  private readonly onopen: (r: Relay) => void;
  private readonly onevent: (e: unknown) => void;

  constructor(url: string, onopen: (r: Relay) => void, onevent: (e: unknown) => void) {
    this.url = url;
    this.onopen = onopen;
    this.onevent = onevent;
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
      if (m[0] === 'EVENT') (asked?.onevent ?? this.onevent)(m[2]);
      else if (m[0] === 'EOSE') asked?.done();
      else if (m[0] === 'CLOSED') {
        if (asked) asked.done();
        else this.error = String(m[2] ?? 'closed').slice(0, 120);
      }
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

/** Keeps one connection to each relay and listens there for whoever reads from it. */
export class Relays {
  private readonly open = new Map<string, Relay>();
  private plan = new Map<string, string[]>();
  private readonly subs = new Map<string, number>();

  private readonly since: () => number;
  private readonly onevent: (e: unknown) => void;

  constructor(since: () => number, onevent: (e: unknown) => void) {
    this.since = since;
    this.onevent = onevent;
  }

  /** Who to listen for, by relay. */
  watch(plan: Map<string, string[]>) {
    const old = this.plan;
    this.plan = plan;
    for (const [url, r] of this.open)
      if (!plan.has(url)) {
        r.close();
        this.open.delete(url);
        this.subs.delete(url);
      }
    for (const [url, people] of plan) {
      const r = this.open.get(url);
      if (!r) this.open.set(url, new Relay(url, (x) => (this.subs.delete(url), this.subscribe(x)), this.onevent));
      else if (people.join() !== old.get(url)?.join()) this.subscribe(r);
    }
  }
  private subscribe(r: Relay) {
    if (r.state !== 'open') return;
    const people = this.plan.get(r.url) ?? [];
    const since = this.since();
    let n = 0;
    for (; n * CHUNK < people.length; n++) {
      const some = people.slice(n * CHUNK, (n + 1) * CHUNK);
      r.send(['REQ', `w${n}`, { kinds: [1, 6, 7, 16], '#p': some, since }, { kinds: [10000], authors: some }]);
    }
    for (let i = n; i < (this.subs.get(r.url) ?? 0); i++) r.send(['CLOSE', `w${i}`]);
    this.subs.set(r.url, n);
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
    return [...this.open.values()].map((r) => ({ url: r.url, state: r.state, error: r.error, people: this.plan.get(r.url)?.length ?? 0 }));
  }
  close() {
    for (const r of this.open.values()) r.close();
    this.open.clear();
  }
}
