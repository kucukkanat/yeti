import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { decode, npubEncode } from 'nostr-tools/nip19';
import type { NostrEvent } from 'nostr-tools/pure';
import { isHex64, nameOf, tagged } from './meaning.ts';
import type { Notifier } from './notifier.ts';
import { Password, SHORTEST } from './password.ts';
import { relayUrl, valid } from './relays.ts';
import { now, type Prefs, type Settings, type Store } from './store.ts';

export interface Options {
  store: Store;
  notifier: Notifier;
  /** Public half of the key that identifies this server to push services. */
  publicKey: string;
  adminPassword: string;
  /** Tests only: any push address, and relays on this machine. */
  allowLocal?: boolean;
  /** Behind a proxy that ends TLS and adds who is calling to `x-forwarded-for`. */
  proxied?: boolean;
}

class Refusal extends Error {
  readonly status: number;

  constructor(status: number, text: string) {
    super(text);
    this.status = status;
  }
}
const sha256 = (s: string | Buffer) => createHash('sha256').update(s).digest();

/** Only the push services of browsers: otherwise anyone could make this server send requests wherever they like. */
export function isPushService(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && !u.port && !u.username && /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/.test(u.hostname);
  } catch {
    return false;
  }
}

/** NIP-98: the request is signed by the account it is for. Returns the public key. */
export function signedBy(header: string | undefined, host: string, path: string, method: string, body: Buffer): string {
  let e: NostrEvent;
  try {
    e = JSON.parse(Buffer.from((header ?? '').replace(/^Nostr /, ''), 'base64').toString()) as NostrEvent;
    const u = new URL(tagged(e, 'u')[0]!);
    // Generous with time: a remote signer may wait for a person.
    const ok = e.kind === 27235 && u.host === host && u.pathname === path && tagged(e, 'method')[0] === method && tagged(e, 'payload')[0] === sha256(body).toString('hex') && Math.abs(now() - e.created_at) < 600;
    if (!ok || !valid(e)) throw new Error();
  } catch {
    throw new Refusal(401, 'This request is not signed correctly. Is the clock of this device right?');
  }
  return e.pubkey;
}

/** Counts per caller in a window of time. */
class Limit {
  private readonly hits = new Map<string, number[]>();
  private readonly max: number;
  private readonly seconds: number;

  constructor(max: number, seconds: number) {
    this.max = max;
    this.seconds = seconds;
  }
  full(who: string) {
    return this.recent(who).length >= this.max;
  }
  hit(who: string) {
    if (this.hits.size > 10000) this.hits.clear();
    this.hits.set(who, [...this.recent(who), now()]);
  }
  clear(who: string) {
    this.hits.delete(who);
  }
  private recent = (who: string) => (this.hits.get(who) ?? []).filter((t) => t > now() - this.seconds);
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req as AsyncIterable<Buffer>) {
    if ((size += c.length) > 65536) throw new Refusal(413, 'Too much data.');
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}
function parse(body: Buffer): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(body.toString());
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    // Refused below.
  }
  throw new Refusal(400, 'Not readable.');
}
const text = (v: unknown, max: number) => (typeof v === 'string' && v.length <= max ? v : '');

function pubkeyOf(input: string): string | null {
  const s = input.trim();
  if (/^[0-9a-f]{64}$/.test(s)) return s;
  try {
    const d = decode(s);
    return d.type === 'npub' ? d.data : d.type === 'nprofile' ? d.data.pubkey : null;
  } catch {
    return null;
  }
}

/** Refuses what makes no sense instead of guessing. */
export function readSettings(v: Record<string, unknown>, allowLocal = false): Settings {
  const lines = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string' && !!s.trim()) : []);
  const whole = (x: unknown, name: string, min: number, max: number) => {
    if (typeof x !== 'number' || !Number.isInteger(x) || x < min || x > max) throw new Refusal(400, `${name} must be between ${min} and ${max}.`);
    return x;
  };
  const relays = lines(v['relays']).map((r) => {
    const u = relayUrl(r, allowLocal);
    if (!u) throw new Refusal(400, `Not a relay address: ${r.slice(0, 80)}`);
    return u;
  });
  if (!relays.length) throw new Refusal(400, 'At least one relay is needed.');
  const allowed = lines(v['allowed']).map((p) => {
    const pk = pubkeyOf(p);
    if (!pk) throw new Refusal(400, `Not a public key: ${p.slice(0, 80)}`);
    return pk;
  });
  const registration = v['registration'];
  if (registration !== 'open' && registration !== 'list' && registration !== 'closed') throw new Refusal(400, 'Choose who can register.');
  return {
    paused: v['paused'] === true,
    registration,
    allowed: [...new Set(allowed)],
    relays: [...new Set(relays)],
    maxRelays: whole(v['maxRelays'], 'Connections', 1, 500),
    hourly: whole(v['hourly'], 'Notifications per hour', 1, 1000),
  };
}

const page = (name: string) => readFileSync(new URL(`./public/${name}`, import.meta.url));
const PAGES: Record<string, { type: string; body: Buffer }> = {
  '/': { type: 'text/html; charset=utf-8', body: page('index.html') },
  '/admin.js': { type: 'text/javascript; charset=utf-8', body: page('admin.js') },
  '/admin.css': { type: 'text/css; charset=utf-8', body: page('admin.css') },
};
const SESSION = 7 * 86400;

export function serve(o: Options): Server {
  const { store, notifier } = o;
  if (!store.get('session-key')) store.set('session-key', randomBytes(32).toString('hex'));
  const secret = store.get<string>('session-key')!;
  const password = new Password(store, o.adminPassword);
  // A new password ends every session.
  const sign = (until: string) => createHmac('sha256', sha256(`${secret} ${password.version}`)).update(until).digest('hex');
  const logins = new Limit(8, 900);
  const calls = new Limit(60, 600);
  /** One for every private message someone sends. */
  const quiets = new Limit(600, 600);
  // The last one is from the proxy itself; anything before it is only claimed.
  const caller = (req: IncomingMessage) => (o.proxied && String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1)!.trim()) || (req.socket.remoteAddress ?? '');

  const isAdmin = (req: IncomingMessage) => {
    const [until, mac] = (/(?:^|;\s*)session=([\w.]+)/.exec(req.headers.cookie ?? '')?.[1] ?? '').split('.');
    return !!until && !!mac && Number(until) > now() && timingSafeEqual(sha256(mac), sha256(sign(until)));
  };
  const cookie = (value: string, age: number) => `session=${value}; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=${age}${o.proxied ? '; Secure' : ''}`;

  const open = (res: ServerResponse) => {
    const until = String(now() + SESSION);
    res.setHeader('set-cookie', cookie(`${until}.${sign(until)}`, SESSION));
  };
  /** Wrong guesses count together, wherever they are made. */
  async function confirm(req: IncomingMessage, input: unknown) {
    const who = caller(req);
    if (logins.full(who)) throw new Refusal(429, 'Too many attempts. Try again in 15 minutes.');
    // Counted first, so that many guesses at once do not slip through.
    logins.hit(who);
    if (!(await password.matches(input))) return false;
    logins.clear(who);
    return true;
  }

  /** Used by the app, from any site. Nothing here depends on cookies. */
  async function api(path: string, req: IncomingMessage): Promise<unknown> {
    if (path === '/api/config' && req.method === 'GET') return { publicKey: o.publicKey };
    if (req.method !== 'POST') throw new Refusal(404, 'Not found.');
    const who = caller(req);
    const limit = path === '/api/quiet' ? quiets : calls;
    if (limit.full(who)) throw new Refusal(429, 'Too many requests. Try again in a few minutes.');
    limit.hit(who);
    const raw = await readBody(req);
    const body = parse(raw);
    const endpoint = text(body['endpoint'], 1000);
    if (path === '/api/subscribe') {
      const pubkey = signedBy(req.headers.authorization, req.headers.host ?? '', path, 'POST', raw);
      const { registration, allowed } = store.settings;
      const known = store.find(endpoint, pubkey);
      if (!known && (registration === 'closed' || (registration === 'list' && !allowed.includes(pubkey)))) throw new Refusal(403, 'This server does not accept new people right now.');
      const keys = (body['keys'] ?? {}) as Record<string, unknown>;
      const p256dh = text(keys['p256dh'], 200);
      const auth = text(keys['auth'], 100);
      if (!(o.allowLocal || isPushService(endpoint)) || Buffer.from(p256dh, 'base64url').length !== 65 || Buffer.from(auth, 'base64url').length !== 16) throw new Refusal(400, 'This browser’s push service is not supported.');
      const p = (body['prefs'] ?? {}) as Record<string, unknown>;
      const prefs: Prefs = { replies: p['replies'] !== false, mentions: p['mentions'] !== false, likes: p['likes'] !== false, messages: p['messages'] === true };
      const urls = (v: unknown) => [...new Set((Array.isArray(v) ? v : []).slice(0, 8).flatMap((u) => relayUrl(u, o.allowLocal) ?? []))].slice(0, 4);
      const relays = urls(body['relays']);
      const dmRelays = prefs.messages ? urls(body['dmRelays']) : [];
      const fresh = store.addDevice({ pubkey, endpoint, p256dh, auth, prefs, relays, dmRelays });
      notifier.changed();
      if (fresh) void notifier.deliver(store.find(endpoint, pubkey)!, { title: 'Notifications are on', body: 'You will hear from Yeti here.', path: '/activity', tag: 'welcome' }, 'welcome');
      return { ok: true };
    }
    // Whoever knows the endpoint is the device itself.
    const pubkey = text(body['pubkey'], 64);
    if (path === '/api/unsubscribe') {
      const d = store.find(endpoint, pubkey);
      if (d) store.removeDevice(d.id);
      notifier.changed();
      return { ok: true };
    }
    const device = store.find(endpoint, pubkey);
    if (path === '/api/check') return { known: !!device, messages: !device?.prefs.messages || notifier.relays.hears(device.dmRelays) };
    if (path === '/api/quiet') {
      if (!device) throw new Refusal(404, 'This device is not registered.');
      notifier.quiet(pubkey, (Array.isArray(body['ids']) ? body['ids'] : []).filter(isHex64).slice(0, 20));
      return { ok: true };
    }
    throw new Refusal(404, 'Not found.');
  }

  async function state() {
    const devices = store.devices();
    const recent = store.recent();
    const shown = devices.slice(0, 500);
    const people = [...new Set([...shown, ...recent].map((d) => d.pubkey))];
    // Names are a nicety; the page does not wait long for them.
    const names = Object.fromEntries(
      await Promise.all(people.map(async (pk) => [pk, nameOf(await Promise.race([notifier.profile(pk), new Promise<undefined>((r) => setTimeout(r, 1500))]))] as const)),
    );
    const { settings } = store;
    return {
      uptime: notifier.uptime,
      memory: Math.round(process.memoryUsage.rss() / 1048576),
      people: new Set(devices.map((d) => d.pubkey)).size,
      deviceCount: devices.length,
      ...store.counts(),
      settings: { ...settings, allowed: settings.allowed.map((p) => npubEncode(p)) },
      relays: notifier.relays.status(),
      devices: shown.map((d) => ({ id: d.id, name: names[d.pubkey], npub: npubEncode(d.pubkey), service: new URL(d.endpoint).hostname, prefs: d.prefs, created: d.created, lastSent: d.lastSent })),
      log: recent.map((l) => ({ at: l.at, what: l.what, status: l.status, name: names[l.pubkey], npub: npubEncode(l.pubkey) })),
    };
  }

  async function admin(path: string, req: IncomingMessage, res: ServerResponse): Promise<unknown> {
    if (req.method === 'POST') {
      // A form on another site can send neither of these.
      const origin = req.headers.origin;
      if (!(req.headers['content-type'] ?? '').startsWith('application/json') || (origin && new URL(origin).host !== req.headers.host)) throw new Refusal(403, 'Not allowed.');
    }
    if (path === '/admin/login' && req.method === 'POST') {
      if (!(await confirm(req, parse(await readBody(req))['password']))) throw new Refusal(401, 'Wrong password.');
      open(res);
      return { ok: true };
    }
    if (!isAdmin(req)) throw new Refusal(401, 'Sign in first.');
    if (path === '/admin/state' && req.method === 'GET') return state();
    if (req.method !== 'POST') throw new Refusal(404, 'Not found.');
    const body = parse(await readBody(req));
    if (path === '/admin/logout') {
      res.setHeader('set-cookie', cookie('', 0));
      return { ok: true };
    }
    if (path === '/admin/password') {
      const next = body['next'];
      if (typeof next !== 'string' || next.length < SHORTEST || next.length > 200) throw new Refusal(400, `The new password needs at least ${SHORTEST} characters.`);
      // Not 401: the session itself is fine.
      if (!(await confirm(req, body['current']))) throw new Refusal(403, 'The current password is wrong.');
      await password.change(next);
      open(res);
      return { ok: true };
    }
    if (path === '/admin/settings') {
      store.settings = readSettings(body, o.allowLocal);
      notifier.changed();
      return { ok: true };
    }
    if (path === '/admin/remove' || path === '/admin/test') {
      const d = store.device(text(body['id'], 64));
      if (!d) throw new Refusal(404, 'This device is gone.');
      if (path === '/admin/remove') {
        store.removeDevice(d.id);
        notifier.changed();
        return { ok: true };
      }
      const status = await notifier.deliver(d, { title: 'Test', body: 'A test from the Yeti push server.', path: '/activity', tag: 'test' }, 'test');
      return { ok: status >= 200 && status < 300, status };
    }
    if (path === '/admin/broadcast') {
      const title = text(body['title'], 80).trim();
      const words = text(body['body'], 300).trim();
      if (!title) throw new Refusal(400, 'A title is needed, of 80 characters at most.');
      if (body['body'] && !words) throw new Refusal(400, 'The text can have 300 characters at most.');
      return notifier.broadcast({ title, body: words, path: '/', tag: `announcement:${now()}` });
    }
    throw new Refusal(404, 'Not found.');
  }

  return createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0]!;
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    if (o.proxied) res.setHeader('strict-transport-security', 'max-age=31536000');
    const json = (status: number, v: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(v));
    };
    const file = PAGES[path];
    if (file && (req.method === 'GET' || req.method === 'HEAD')) {
      res.writeHead(200, {
        'content-type': file.type,
        'cache-control': 'no-cache',
        'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src data:; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
      });
      res.end(file.body);
      return;
    }
    if (path === '/health') return json(200, { ok: true });
    const fail = (e: unknown) => {
      if (!(e instanceof Refusal)) console.error(e);
      if (!res.headersSent) json(e instanceof Refusal ? e.status : 500, { error: e instanceof Refusal ? e.message : 'Something went wrong.' });
    };
    if (path.startsWith('/api/')) {
      res.setHeader('access-control-allow-origin', '*');
      if (req.method === 'OPTIONS') {
        res.writeHead(204, { 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST', 'access-control-max-age': '86400' });
        res.end();
        return;
      }
      api(path, req).then((v) => json(200, v), fail);
      return;
    }
    if (path.startsWith('/admin/')) {
      admin(path, req, res).then((v) => json(200, v), fail);
      return;
    }
    json(404, { error: 'Not found.' });
  });
}
