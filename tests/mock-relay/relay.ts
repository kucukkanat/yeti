import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { matchFilters, type Filter } from 'nostr-tools/filter';
import { verifyEvent, type NostrEvent } from 'nostr-tools/pure';
import { WebSocketServer, type WebSocket } from 'ws';
import { MEDIA } from './media.ts';

export interface MockRelayOptions {
  port?: number;
  /** Delay before every answer, in ms. */
  latency?: number;
  /** Return a reason such as "blocked: no" to refuse an event. */
  refuse?: (e: NostrEvent) => string | null;
  /** Require NIP-42 authentication for everything. */
  requireAuth?: boolean;
  /** Most events per filter. */
  maxPage?: number;
  log?: boolean;
}

const replaceable = (k: number) => k === 0 || k === 3 || (k >= 10000 && k < 20000);
const addressable = (k: number) => k >= 30000 && k < 40000;
const d = (e: NostrEvent) => (addressable(e.kind) ? (e.tags.find((t) => t[0] === 'd')?.[1] ?? '') : '');

/** A small in-memory relay: NIP-01, NIP-09, NIP-42 on request, plain-text NIP-50. Never talks to the outside. */
export class MockRelay {
  readonly events = new Map<string, NostrEvent>();
  /** Every EVENT received over the wire, accepted or not. */
  readonly received: NostrEvent[] = [];
  readonly requests: Filter[][] = [];
  readonly authenticated: string[] = [];
  private http?: Server;
  private wss?: WebSocketServer;
  private subs = new Map<WebSocket, Map<string, Filter[]>>();
  options: MockRelayOptions;
  url = '';

  constructor(options: MockRelayOptions = {}) {
    this.options = options;
  }

  async start(): Promise<this> {
    this.http = createServer((req, res) => {
      const m = MEDIA[decodeURIComponent((req.url ?? '').replace('/media/', ''))];
      res.setHeader('access-control-allow-origin', '*');
      if (this.upload(req, res)) return;
      if (!m) {
        res.statusCode = 404;
        res.end('not found');
        return;
      }
      res.setHeader('content-type', 'image/svg+xml');
      res.end(m);
    });
    this.wss = new WebSocketServer({ server: this.http });
    this.wss.on('connection', (ws) => this.accept(ws));
    const port = this.options.port ?? (this.url ? Number(new URL(this.url).port) : 0);
    await new Promise<void>((resolve, reject) => {
      this.http!.once('error', reject);
      this.http!.listen(port, '127.0.0.1', resolve);
    });
    this.url = `ws://localhost:${(this.http.address() as AddressInfo).port}`;
    return this;
  }
  /** Files received over HTTP by hash, as a Blossom server would keep them. */
  readonly files = new Map<string, { type: string; body: Buffer; auth: NostrEvent }>();
  private upload(req: IncomingMessage, res: ServerResponse): boolean {
    const file = this.files.get((req.url ?? '').slice(1, 65));
    if (file && req.method === 'GET') {
      res.setHeader('content-type', file.type);
      res.end(file.body);
      return true;
    }
    if (req.method === 'OPTIONS') {
      res.setHeader('access-control-allow-headers', '*, authorization');
      res.setHeader('access-control-allow-methods', '*');
      res.end();
      return true;
    }
    if (req.method !== 'PUT' || req.url !== '/upload') return false;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const sha256 = createHash('sha256').update(body).digest('hex');
      const type = req.headers['content-type'] ?? 'application/octet-stream';
      let auth: NostrEvent | undefined;
      try {
        auth = JSON.parse(Buffer.from((req.headers.authorization ?? '').replace('Nostr ', ''), 'base64').toString()) as NostrEvent;
      } catch {
        // Refused below.
      }
      if (!auth || !verifyEvent({ ...auth }) || auth.kind !== 24242 || !auth.tags.some((t) => t[0] === 'x' && t[1] === sha256)) {
        res.statusCode = 401;
        res.end('sign in first');
        return;
      }
      this.files.set(sha256, { type, body, auth });
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ url: `${this.url.replace('ws', 'http')}/${sha256}`, sha256, size: body.length, type, uploaded: Math.floor(Date.now() / 1000) }));
    });
    return true;
  }
  async stop(): Promise<void> {
    this.dropConnections();
    this.wss?.close();
    await new Promise<void>((r) => (this.http ? this.http.close(() => r()) : r()));
  }
  /** Cut every client off, as a flaky network would. */
  dropConnections() {
    for (const ws of this.wss?.clients ?? []) ws.terminate();
  }
  /** End every open subscription with a reason, as relays do when they are idle or busy. The socket stays open. */
  closeSubs(reason: string) {
    for (const [ws, subs] of this.subs) {
      for (const id of subs.keys()) this.send(ws, ['CLOSED', id, reason]);
      subs.clear();
    }
  }
  get connections() {
    return this.wss?.clients.size ?? 0;
  }

  /** Store and broadcast without checks. For seeding. */
  add(e: NostrEvent): boolean {
    if (this.events.has(e.id)) return true;
    if (replaceable(e.kind) || addressable(e.kind)) {
      for (const o of this.events.values()) {
        if (o.kind !== e.kind || o.pubkey !== e.pubkey || d(o) !== d(e)) continue;
        if (o.created_at > e.created_at) return false;
        this.events.delete(o.id);
      }
    }
    if (e.kind === 5) for (const t of e.tags) if (t[0] === 'e' && this.events.get(t[1]!)?.pubkey === e.pubkey) this.events.delete(t[1]!);
    this.events.set(e.id, e);
    for (const [ws, subs] of this.subs) for (const [id, filters] of subs) if (matchFilters(filters, e)) this.send(ws, ['EVENT', id, e]);
    return true;
  }

  private send(ws: WebSocket, msg: unknown[]) {
    const go = () => ws.readyState === 1 && ws.send(JSON.stringify(msg));
    if (this.options.latency) setTimeout(go, this.options.latency);
    else go();
  }

  private query(filters: Filter[]): NostrEvent[] {
    const out = new Map<string, NostrEvent>();
    const sorted = [...this.events.values()].sort((a, b) => b.created_at - a.created_at);
    for (const f of filters) {
      let left = Math.min(f.limit ?? 500, this.options.maxPage ?? 500);
      const words = f.search?.toLowerCase().split(/\s+/).filter(Boolean);
      for (const e of sorted) {
        if (left <= 0) break;
        if (!matchFilters([f], e) || (words && !words.every((w) => e.content.toLowerCase().includes(w)))) continue;
        out.set(e.id, e);
        left--;
      }
    }
    return [...out.values()].sort((a, b) => b.created_at - a.created_at);
  }

  private accept(ws: WebSocket) {
    const subs = new Map<string, Filter[]>();
    this.subs.set(ws, subs);
    let authed = !this.options.requireAuth;
    const challenge = `c${Math.random()}`;
    if (!authed) this.send(ws, ['AUTH', challenge]);
    ws.on('close', () => this.subs.delete(ws));
    ws.on('error', () => undefined);
    ws.on('message', (raw) => {
      const [type, a, ...rest] = JSON.parse(String(raw)) as [string, unknown, ...unknown[]];
      if (this.options.log) console.log(type, typeof a === 'string' ? a : `kind ${(a as NostrEvent).kind}`, JSON.stringify(rest).slice(0, 160));
      if (type === 'REQ') {
        const id = a as string;
        const filters = rest as Filter[];
        this.requests.push(filters);
        if (!authed) return this.send(ws, ['CLOSED', id, 'auth-required: sign in first']);
        subs.set(id, filters);
        for (const e of this.query(filters)) this.send(ws, ['EVENT', id, e]);
        this.send(ws, ['EOSE', id]);
      } else if (type === 'CLOSE') subs.delete(a as string);
      else if (type === 'EVENT') {
        const e = a as NostrEvent;
        this.received.push(e);
        const reason = !authed ? 'auth-required: sign in first' : !verifyEvent({ ...e }) ? 'invalid: bad signature' : (this.options.refuse?.(e) ?? null);
        if (!reason) this.add(e);
        this.send(ws, ['OK', e.id, !reason, reason ?? '']);
      } else if (type === 'AUTH') {
        const e = a as NostrEvent;
        authed = verifyEvent({ ...e }) && e.kind === 22242 && e.tags.some((t) => t[0] === 'challenge' && t[1] === challenge);
        if (authed) this.authenticated.push(e.pubkey);
        this.send(ws, ['OK', e.id, authed, authed ? '' : 'invalid: bad authentication']);
      }
    });
  }
}
