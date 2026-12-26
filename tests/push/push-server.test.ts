// @vitest-environment node
/** Drives the real program from outside. `npm run test:push` builds it first. */
import { spawn, type ChildProcess } from 'node:child_process';
import { createDecipheriv, createECDH, createHash, createPublicKey, hkdfSync, randomBytes, scryptSync, verify } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { neventEncode, npubEncode } from 'nostr-tools/nip19';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { MockRelay } from '../mock-relay/relay';
import { relay, sleep, someone, until, type Person } from '../unit/helpers';

const PROGRAM = process.env['PUSH_SERVER'] ?? 'server/target/release/yeti-push';
const PASSWORD = 'correct horse battery';
interface Message {
  title: string;
  body: string;
  path: string;
  tag: string;
}
interface State {
  settings: Record<string, unknown>;
  devices: { id: string; npub: string; name: string; service: string }[];
  relays: { url: string; state: string; dmError: string }[];
  log: { what: string; status: number }[];
}
let r: MockRelay;
let program: ChildProcess;
let browser: Server;
let dir: string;
let url: string;
let answer = 201;
let sent: { endpoint: string; m: Message }[] = [];

/** What a browser has: a key pair and a secret. */
const pair = createECDH('prime256v1');
const p256dh = pair.generateKeys();
const auth = randomBytes(16);
const keys = { p256dh: p256dh.toString('base64url'), auth: auth.toString('base64url') };
const derive = (salt: Buffer, secret: Buffer, info: Buffer, n: number) => Buffer.from(hkdfSync('sha256', secret, salt, info, n));
/** RFC 8291, the side of the browser. */
function decrypt(b: Buffer): string {
  const salt = b.subarray(0, 16);
  const theirs = b.subarray(21, 21 + b[20]!);
  const sealed = b.subarray(21 + b[20]!);
  const ikm = derive(auth, pair.computeSecret(theirs), Buffer.concat([Buffer.from('WebPush: info\0'), p256dh, theirs]), 32);
  const d = createDecipheriv('aes-128-gcm', derive(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16), derive(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12));
  d.setAuthTag(sealed.subarray(-16));
  const plain = Buffer.concat([d.update(sealed.subarray(0, -16)), d.final()]);
  expect(plain.at(-1)).toBe(2);
  return plain.subarray(0, -1).toString();
}
/** RFC 8292: the server is who it says. */
function vapid(header: string, origin: string) {
  const [, token, key] = /^vapid t=([\w.-]+), k=([\w-]+)$/.exec(header)!;
  const [head, claims, sig] = token!.split('.') as [string, string, string];
  const raw = Buffer.from(key!, 'base64url');
  const jwk = { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') };
  expect(verify('sha256', Buffer.from(`${head}.${claims}`), { key: createPublicKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url'))).toBe(true);
  const c = JSON.parse(Buffer.from(claims, 'base64url').toString()) as { aud: string; exp: number; sub: string };
  expect(c).toMatchObject({ aud: origin, sub: 'https://github.com/kucukkanat/yeti' });
  expect(c.exp).toBeGreaterThan(Date.now() / 1000 + 3600);
  expect(c.exp).toBeLessThan(Date.now() / 1000 + 86400);
}
const wrong: unknown[] = [];
async function start(extra: Record<string, string> = {}): Promise<string> {
  program = spawn(PROGRAM, { env: { ADMIN_PASSWORD: PASSWORD, ALLOW_LOCAL: '1', HOLD_MS: '150', PORT: '0', DATA_DIR: dir, ...extra }, stdio: ['ignore', 'pipe', 'inherit'] });
  const port = await new Promise<string>((done, fail) => {
    program.stdout!.on('data', (d: Buffer) => done(/Listening on (\d+)/.exec(String(d))![1]!));
    program.once('error', fail);
    program.once('exit', (code) => fail(new Error(`exit ${code}`)));
  });
  return (url = `http://127.0.0.1:${port}`);
}
const stop = () => new Promise<void>((done) => (program.exitCode !== null ? done() : (program.once('exit', () => done()), program.kill())));
/** What it has written down. */
function db<T>(sql: string, ...args: string[]): T[] {
  const d = new DatabaseSync(join(dir, 'push.db'), { readOnly: true });
  try {
    return d.prepare(sql).all(...args) as T[];
  } finally {
    d.close();
  }
}
const isPrimed = (pk: string) => db('SELECT 1 FROM primed WHERE relay = ? AND pubkey = ?', r.url, pk).length > 0;
const devices = () => db<{ pubkey: string }>('SELECT pubkey FROM devices').map((d) => d.pubkey);

let push = '';
beforeEach(async () => {
  answer = 201;
  sent = [];
  wrong.length = 0;
  r = await relay();
  dir = mkdtempSync(join(tmpdir(), 'yeti-push-'));
  browser = createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on('data', (b: Buffer) => parts.push(b));
    req.on('end', () => {
      try {
        vapid(req.headers.authorization!, push);
        expect(req.headers).toMatchObject({ ttl: '86400', urgency: 'high', 'content-encoding': 'aes128gcm' });
        sent.push({ endpoint: push + req.url!, m: JSON.parse(decrypt(Buffer.concat(parts))) as Message });
      } catch (e) {
        wrong.push(e);
      }
      res.writeHead(answer).end();
    });
  });
  await new Promise<void>((done) => browser.listen(0, done));
  push = `http://localhost:${(browser.address() as AddressInfo).port}`;
  // Before the first start, so that it never looks for a real relay.
  const d = new DatabaseSync(join(dir, 'push.db'));
  d.exec('CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  d.prepare('INSERT INTO kv VALUES (?, ?)').run('settings', JSON.stringify({ relays: [r.url] }));
  d.close();
  await start();
});
afterEach(async () => {
  await stop();
  browser.close();
  browser.closeAllConnections();
  await r.stop();
  rmSync(dir, { recursive: true, force: true });
  expect(wrong).toEqual([]);
});

const endpointOf = (p: Person) => `${push}/${p.pk}`;
async function subscribe(p: Person, o: { endpoint?: string; dmRelays?: string[]; prefs?: object; signer?: Person; signedBody?: string } = {}) {
  const body = JSON.stringify({ endpoint: o.endpoint ?? endpointOf(p), keys, prefs: o.prefs ?? {}, relays: [], dmRelays: o.dmRelays ?? [] });
  const payload = createHash('sha256').update(o.signedBody ?? body).digest('hex');
  const e = (o.signer ?? p).sign(27235, '', [['u', `${url}/api/subscribe`], ['method', 'POST'], ['payload', payload]]);
  return fetch(`${url}/api/subscribe`, { method: 'POST', body, headers: { authorization: `Nostr ${btoa(JSON.stringify(e))}` } });
}
const post = (path: string, body: object, cookie = '') => fetch(url + path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', cookie } });
const signIn = async () => (await post('/admin/login', { password: PASSWORD })).headers.get('set-cookie')!.split(';')[0]!;
const stateOf = async (cookie: string) => (await (await fetch(`${url}/admin/state`, { headers: { cookie } })).json()) as State;
async function set(change: object) {
  const cookie = await signIn();
  expect((await post('/admin/settings', { ...(await stateOf(cookie)).settings, ...change }, cookie)).status).toBe(200);
}
/** Registered, greeted, and listened for at the relay. */
async function joined(p: Person, o: Parameters<typeof subscribe>[1] = {}) {
  expect((await subscribe(p, o)).status).toBe(200);
  await until(() => r.requests.some((f) => f.some((x) => x['#p']?.includes(p.pk))));
  await until(() => sent.length);
  sent = [];
}

test('replies, mentions and likes reach the person they are for, once', async () => {
  const [me, other] = [someone(), someone()];
  r.add(other.sign(0, JSON.stringify({ name: 'Mara' })));
  const mine = me.sign(1, 'My note');
  r.add(mine);
  await joined(me);
  const reply = other.sign(1, 'Nice one', [['e', mine.id, '', 'root'], ['p', me.pk]]);
  r.add(reply);
  await until(() => sent.length === 1);
  expect(sent[0]!.m).toMatchObject({ title: 'Mara replied', body: 'Nice one', tag: reply.id });
  r.add(other.sign(7, '+', [['e', mine.id], ['p', me.pk]]));
  await until(() => sent.length === 2);
  expect(sent[0]!.m.path).toBe(`/n/${neventEncode({ id: reply.id, author: other.pk })}`);
  expect(sent[1]!.m).toEqual({ title: 'Mara liked your note', body: 'My note', path: `/n/${neventEncode({ id: mine.id, author: me.pk })}`, tag: `like:${mine.id}` });
  r.add(other.sign(1, `hello nostr:${npubEncode(me.pk)}`, [['p', me.pk]]));
  await until(() => sent.length === 3);
  expect(sent[2]!.m).toMatchObject({ title: 'Mara mentioned you', body: 'hello @…' });
  // The relay sends everything again after a reconnect.
  const before = r.requests.length;
  r.dropConnections();
  await until(() => r.requests.length > before, 8000);
  await sleep(150);
  expect(sent).toHaveLength(3);
});

test('stays quiet about own notes, other conversations, muted people, forgeries and unwanted kinds', async () => {
  const [me, other, muted] = [someone(), someone(), someone()];
  const mine = me.sign(1, 'My note');
  const theirs = other.sign(1, 'Theirs');
  r.add(mine);
  r.add(theirs);
  r.add(me.sign(10000, '', [['p', muted.pk]]));
  await joined(me, { prefs: { likes: false } });
  await sleep(100);
  r.add(me.sign(1, 'Myself', [['e', mine.id, '', 'root'], ['p', me.pk]]));
  r.add(other.sign(1, 'To someone else', [['e', theirs.id, '', 'root'], ['p', me.pk]]));
  r.add(muted.sign(1, 'Rude', [['e', mine.id, '', 'root'], ['p', me.pk]]));
  r.add(other.sign(7, '+', [['e', mine.id], ['p', me.pk]]));
  const real = other.sign(1, 'Real', [['e', mine.id, '', 'root'], ['p', me.pk]]);
  r.add({ ...real, content: 'Forged' });
  r.events.delete(real.id);
  await sleep(200);
  expect(sent).toHaveLength(0);
  r.add(real);
  await until(() => sent.length === 1);
  expect(sent[0]!.m.body).toBe('Real');
});

test('private messages: says that one came, but not for old ones or own copies', async () => {
  const [me, other] = [someone(), someone()];
  // Envelopes are signed by throwaway keys and carry an earlier date.
  const envelope = (to = me) => someone().sign(1059, 'secret', [['p', to.pk]], Math.floor(Date.now() / 1000) - 86400);
  r.add(envelope());
  await joined(me, { prefs: { messages: true }, dmRelays: [r.url] });
  await until(() => isPrimed(me.pk));
  await sleep(250);
  expect(sent).toHaveLength(0);
  const copy = envelope();
  const endpoint = endpointOf(me);
  r.add(copy);
  // Only someone's own device can say so, and only for themselves.
  expect((await post('/api/quiet', { endpoint: `${push}/guess`, pubkey: me.pk, ids: [copy.id] })).status).toBe(404);
  expect((await post('/api/quiet', { endpoint, pubkey: me.pk, ids: [copy.id] })).status).toBe(200);
  r.add(envelope(other));
  await sleep(300);
  expect(sent).toHaveLength(0);
  r.add(envelope());
  r.add(envelope());
  await until(() => sent.length);
  await sleep(250);
  expect(sent.map((s) => s.m)).toEqual([{ title: 'New private message', body: '', path: '/messages', tag: 'messages' }]);
  expect(await (await post('/api/check', { endpoint, pubkey: me.pk })).json()).toEqual({ known: true, messages: true });
});

test('private messages: news from while the connection was gone', async () => {
  const me = someone();
  await joined(me, { prefs: { messages: true }, dmRelays: [r.url] });
  await until(() => isPrimed(me.pk));
  const { url: at } = r;
  await r.stop();
  r.add(someone().sign(1059, 'secret', [['p', me.pk]]));
  await r.start();
  expect(r.url).toBe(at);
  await until(() => sent.length, 9000);
  expect(sent[0]!.m.title).toBe('New private message');
});

test('private messages: off unless asked for, and honest when no inbox lets the server listen', async () => {
  const closed = await relay({ requireAuth: true });
  const me = someone();
  await joined(me);
  r.add(someone().sign(1059, 'secret', [['p', me.pk]]));
  await sleep(300);
  expect(sent).toHaveLength(0);
  await subscribe(me, { prefs: { messages: true }, dmRelays: [closed.url] });
  const cookie = await signIn();
  const heard = async () => ((await (await post('/api/check', { endpoint: endpointOf(me), pubkey: me.pk })).json()) as { messages: boolean }).messages;
  await until(() => (async () => (await stateOf(cookie)).relays.some((x) => x.dmError.startsWith('auth-required')))());
  expect(await heard()).toBe(false);
  await closed.stop();
});

test('only the account itself can register, for exactly what it signed', async () => {
  const [me, other] = [someone(), someone()];
  expect((await subscribe(me, { signedBody: 'something else' })).status).toBe(401);
  expect((await fetch(`${url}/api/subscribe`, { method: 'POST', body: '{}' })).status).toBe(401);
  // Signed by someone else: it counts for them, not for me.
  await subscribe(me, { signer: other });
  expect(devices()).toEqual([other.pk]);
  await set({ registration: 'closed' });
  expect((await subscribe(me)).status).toBe(403);
  await set({ registration: 'list', allowed: [npubEncode(me.pk)] });
  expect((await subscribe(me)).status).toBe(200);
  expect((await post('/api/unsubscribe', { endpoint: endpointOf(me), pubkey: me.pk })).status).toBe(200);
  expect(devices()).not.toContain(me.pk);
});

test('a subscription the browser has ended is dropped', async () => {
  answer = 410;
  await subscribe(someone());
  await until(() => sent.length && !devices().length);
});

test('the admin page needs the password, and slows down guessing', async () => {
  expect((await fetch(`${url}/admin/state`)).status).toBe(401);
  expect((await post('/admin/settings', {}, 'session=9999999999.abc')).status).toBe(401);
  const cookie = await signIn();
  const me = someone();
  await joined(me);
  const state = await stateOf(cookie);
  expect(state.devices).toMatchObject([{ npub: npubEncode(me.pk), service: 'localhost', name: 'Someone' }]);
  expect(state.log).toMatchObject([{ what: 'welcome', status: 201 }]);
  expect(JSON.stringify(state)).not.toContain(endpointOf(me));
  expect(await (await post('/admin/test', { id: state.devices[0]!.id }, cookie)).json()).toEqual({ ok: true, status: 201 });
  expect((await post('/admin/broadcast', { title: 'Hello', body: 'All' }, cookie)).ok).toBe(true);
  expect(sent.at(-1)!.m).toMatchObject({ title: 'Hello', body: 'All' });
  const settings = { ...state.settings, relays: ['http://nope'] };
  expect((await post('/admin/settings', settings, cookie)).status).toBe(400);
  expect((await post('/admin/remove', { id: state.devices[0]!.id }, cookie)).ok).toBe(true);
  expect(devices()).toHaveLength(0);
  for (let i = 0; i < 8; i++) await post('/admin/login', { password: 'wrong' });
  expect((await post('/admin/login', { password: PASSWORD })).status).toBe(429);
});

test('the password can be changed, which ends other sessions', async () => {
  const [here, elsewhere] = [await signIn(), await signIn()];
  const next = 'a much better password';
  const state = (cookie: string) => fetch(`${url}/admin/state`, { headers: { cookie } });
  expect((await post('/admin/password', { current: PASSWORD, next })).status).toBe(401);
  expect((await post('/admin/password', { current: 'wrong', next }, here)).status).toBe(403);
  expect((await post('/admin/password', { current: PASSWORD, next: 'short' }, here)).status).toBe(400);
  expect((await state(elsewhere)).status).toBe(200);
  const r = await post('/admin/password', { current: PASSWORD, next }, here);
  expect(r.status).toBe(200);
  expect((await state(r.headers.get('set-cookie')!.split(';')[0]!)).status).toBe(200);
  expect((await state(elsewhere)).status).toBe(401);
  expect((await post('/admin/login', { password: PASSWORD })).status).toBe(401);
  expect((await post('/admin/login', { password: next })).status).toBe(200);
  // After a restart it still holds, until another ADMIN_PASSWORD is set.
  await stop();
  await start();
  expect((await state(r.headers.get('set-cookie')!.split(';')[0]!)).status).toBe(200);
  expect((await post('/admin/login', { password: next })).status).toBe(200);
  await stop();
  await start({ ADMIN_PASSWORD: 'set again from outside' });
  expect((await post('/admin/login', { password: next })).status).toBe(401);
  expect((await post('/admin/login', { password: 'set again from outside' })).status).toBe(200);
});

test('goes on with a database the server before it has written', async () => {
  const [me, other] = [someone(), someone()];
  await stop();
  const pairOfServer = createECDH('prime256v1');
  const publicKey = pairOfServer.generateKeys('base64url');
  const d = new DatabaseSync(join(dir, 'push.db'));
  const put = (k: string, v: unknown) => d.prepare('INSERT OR REPLACE INTO kv VALUES (?, ?)').run(k, JSON.stringify(v));
  put('vapid', { publicKey, privateKey: pairOfServer.getPrivateKey('base64url') });
  const next = 'chosen in the page';
  put('password', { salt: 'ab', hash: scryptSync(next, 'ab', 32).toString('hex'), over: createHash('sha256').update(`password ${PASSWORD}`).digest('hex') });
  d.prepare("INSERT INTO devices (id, pubkey, endpoint, p256dh, auth, prefs, relays, created, dmRelays) VALUES (?, ?, ?, ?, ?, ?, '[]', 1, '[]')").run(createHash('sha256').update(`${me.pk} ${endpointOf(me)}`).digest('hex').slice(0, 24), me.pk, endpointOf(me), keys.p256dh, keys.auth, '{"replies":true,"mentions":true,"likes":true}');
  d.close();
  await start();
  expect(await (await fetch(`${url}/api/config`)).json()).toEqual({ publicKey });
  expect(await (await post('/api/check', { endpoint: endpointOf(me), pubkey: me.pk })).json()).toEqual({ known: true, messages: true });
  expect((await post('/admin/login', { password: next })).status).toBe(200);
  r.add(other.sign(1, `nostr:${npubEncode(me.pk)}`, [['p', me.pk]]));
  await until(() => sent.length);
  expect(sent[0]!.m.title).toBe('Someone mentioned you');
});

test('pages, addresses and bodies that make no sense', async () => {
  const page = await fetch(url);
  expect(page.headers.get('content-type')).toBe('text/html; charset=utf-8');
  expect(page.headers.get('content-security-policy')).toContain("default-src 'none'");
  expect(await page.text()).toContain('admin.js');
  expect((await fetch(`${url}/nope`)).status).toBe(404);
  const asked = await fetch(`${url}/api/check`, { method: 'OPTIONS' });
  expect([asked.status, asked.headers.get('access-control-allow-origin'), asked.headers.get('access-control-allow-headers')]).toEqual([204, '*', 'authorization, content-type']);
  expect((await fetch(`${url}/api/check`, { method: 'POST', body: '[' })).status).toBe(400);
  expect((await fetch(`${url}/api/check`, { method: 'POST', body: 'x'.repeat(70000) })).status).toBe(413);
  expect((await fetch(`${url}/admin/login`, { method: 'POST', body: `{"password":"${PASSWORD}"}`, headers: { 'content-type': 'application/json', origin: 'https://evil.example' } })).status).toBe(403);
  // Not a push service, on a server that is not for tests.
  await stop();
  await start({ ALLOW_LOCAL: '' });
  const r = await subscribe(someone());
  expect(r.status).toBe(400);
});

test('behind a proxy the limits count whoever the proxy names, not what the caller claims', async () => {
  await stop();
  await start({ PROXIED: '1' });
  const guess = (from: string) =>
    fetch(`${url}/admin/login`, { method: 'POST', body: '{"password":"wrong"}', headers: { 'content-type': 'application/json', 'x-forwarded-for': from } }).then((r) => r.status);
  for (let i = 0; i < 8; i++) expect(await guess(`10.0.0.${i}, 203.0.113.7`)).toBe(401);
  expect(await guess('10.0.0.99, 203.0.113.7')).toBe(429);
  expect(await guess('203.0.113.8')).toBe(401);
});
