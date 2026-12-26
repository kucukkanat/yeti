// @vitest-environment node
import { createHash } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { npubEncode } from 'nostr-tools/nip19';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { isPushService, serve } from '../../server/http.ts';
import { excerpt, type Message } from '../../server/meaning.ts';
import { Notifier } from '../../server/notifier.ts';
import { Password } from '../../server/password.ts';
import { relayUrl } from '../../server/relays.ts';
import { Store } from '../../server/store.ts';
import type { MockRelay } from '../mock-relay/relay';
import { relay, sleep, someone, until, type Person } from './helpers';

const PASSWORD = 'correct horse battery';
let r: MockRelay;
let store: Store;
let notifier: Notifier;
let server: Server;
let url: string;
let answer = 201;
let sent: { endpoint: string; m: Message }[] = [];

beforeEach(async () => {
  answer = 201;
  sent = [];
  r = await relay();
  store = new Store(':memory:');
  store.settings = { ...store.settings, relays: [r.url] };
  notifier = new Notifier(store, async (d, payload) => (sent.push({ endpoint: d.endpoint, m: JSON.parse(payload) as Message }), answer), true, 150);
  server = serve({ store, notifier, publicKey: 'key', adminPassword: PASSWORD, allowLocal: true });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  notifier.close();
  server.close();
  server.closeAllConnections();
  store.close();
  await r.stop();
});

const keys = { p256dh: Buffer.alloc(65, 4).toString('base64url'), auth: Buffer.alloc(16, 1).toString('base64url') };
async function subscribe(p: Person, o: { endpoint?: string; dmRelays?: string[]; prefs?: object; signer?: Person; signedBody?: string } = {}) {
  const body = JSON.stringify({ endpoint: o.endpoint ?? `https://push.example/${p.pk}`, keys, prefs: o.prefs ?? {}, relays: [], dmRelays: o.dmRelays ?? [] });
  const payload = createHash('sha256').update(o.signedBody ?? body).digest('hex');
  const e = (o.signer ?? p).sign(27235, '', [['u', `${url}/api/subscribe`], ['method', 'POST'], ['payload', payload]]);
  return fetch(`${url}/api/subscribe`, { method: 'POST', body, headers: { authorization: `Nostr ${btoa(JSON.stringify(e))}` } });
}
const post = (path: string, body: object, cookie = '') => fetch(url + path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', cookie } });
const signIn = async () => (await post('/admin/login', { password: PASSWORD })).headers.get('set-cookie')!.split(';')[0]!;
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
  expect(sent[1]!.m).toMatchObject({ title: 'Mara liked your note', body: 'My note' });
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
  await until(() => store.isPrimed(r.url, me.pk));
  await sleep(250);
  expect(sent).toHaveLength(0);
  const copy = envelope();
  const endpoint = `https://push.example/${me.pk}`;
  r.add(copy);
  // Only someone's own device can say so, and only for themselves.
  expect((await post('/api/quiet', { endpoint: 'https://push.example/guess', pubkey: me.pk, ids: [copy.id] })).status).toBe(404);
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
  await until(() => store.isPrimed(r.url, me.pk));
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
  const heard = async () => ((await (await post('/api/check', { endpoint: `https://push.example/${me.pk}`, pubkey: me.pk })).json()) as { messages: boolean }).messages;
  await until(() => notifier.relays.status().some((x) => x.dmError.startsWith('auth-required')));
  expect(await heard()).toBe(false);
  await closed.stop();
});

test('only the account itself can register, for exactly what it signed', async () => {
  const [me, other] = [someone(), someone()];
  expect((await subscribe(me, { signedBody: 'something else' })).status).toBe(401);
  expect((await fetch(`${url}/api/subscribe`, { method: 'POST', body: '{}' })).status).toBe(401);
  // Signed by someone else: it counts for them, not for me.
  await subscribe(me, { signer: other });
  expect(store.devices().map((d) => d.pubkey)).toEqual([other.pk]);
  store.settings = { ...store.settings, registration: 'closed' };
  expect((await subscribe(me)).status).toBe(403);
  store.settings = { ...store.settings, registration: 'list', allowed: [me.pk] };
  expect((await subscribe(me)).status).toBe(200);
  expect((await post('/api/unsubscribe', { endpoint: `https://push.example/${me.pk}`, pubkey: me.pk })).status).toBe(200);
  expect(store.devices(me.pk)).toHaveLength(0);
});

test('a subscription the browser has ended is dropped', async () => {
  answer = 410;
  await subscribe(someone());
  await until(() => store.devices().length === 0);
});

test('the admin page needs the password, and slows down guessing', async () => {
  expect((await fetch(`${url}/admin/state`)).status).toBe(401);
  expect((await post('/admin/settings', {}, 'session=9999999999.abc')).status).toBe(401);
  const cookie = await signIn();
  const me = someone();
  await joined(me);
  const state = (await (await fetch(`${url}/admin/state`, { headers: { cookie } })).json()) as { devices: { id: string }[] };
  expect(JSON.stringify(state)).not.toContain('push.example/');
  expect((await post('/admin/broadcast', { title: 'Hello', body: 'All' }, cookie)).ok).toBe(true);
  expect(sent.at(-1)!.m).toMatchObject({ title: 'Hello', body: 'All' });
  const settings = { ...store.settings, relays: ['http://nope'] };
  expect((await post('/admin/settings', settings, cookie)).status).toBe(400);
  expect((await post('/admin/remove', { id: state.devices[0]!.id }, cookie)).ok).toBe(true);
  expect(store.devices()).toHaveLength(0);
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
  expect(await new Password(store, PASSWORD).matches(next)).toBe(true);
  expect(await new Password(store, 'set again from outside').matches(next)).toBe(false);
  expect(await new Password(store, 'set again from outside').matches('set again from outside')).toBe(true);
});

test('addresses from strangers lead only to relays and push services', () => {
  for (const u of ['ws://relay.example.com', 'wss://localhost', 'wss://10.0.0.1', 'wss://[fdaa::3]', 'wss://db.internal', 'wss://a.example.com:22', 'https://a.example.com', 7]) expect(relayUrl(u)).toBeNull();
  expect(relayUrl('wss://nos.lol/')).toBe('wss://nos.lol');
  expect(isPushService('https://fcm.googleapis.com/fcm/send/x')).toBe(true);
  expect(isPushService('https://web.push.apple.com/x')).toBe(true);
  for (const u of ['https://evilfcm.googleapis.com.example.com/', 'https://notpush.apple.com.evil.com', 'http://fcm.googleapis.com/', 'https://xfcm.googleapis.com/']) expect(isPushService(u)).toBe(false);
});

test('one short line of a note', () => {
  const note = (content: string, tags: string[][] = []) => ({ ...someone().sign(1, content, tags) });
  expect(excerpt(note('a\n\nb\u202e  c https://x.com/y.jpg'))).toBe('a b c 📎');
  expect([...excerpt(note('🙂'.repeat(300)))]).toHaveLength(160);
  expect(excerpt(note('secret', [['content-warning', '']]))).toBe('Sensitive content');
});

test('behind a proxy the limits count whoever the proxy names, not what the caller claims', async () => {
  const behind = serve({ store, notifier, publicKey: 'key', adminPassword: PASSWORD, proxied: true });
  await new Promise<void>((done) => behind.listen(0, '127.0.0.1', done));
  try {
    const guess = (from: string) =>
      fetch(`http://127.0.0.1:${(behind.address() as AddressInfo).port}/admin/login`, { method: 'POST', body: '{"password":"wrong"}', headers: { 'content-type': 'application/json', 'x-forwarded-for': from } }).then((r) => r.status);
    for (let i = 0; i < 8; i++) expect(await guess(`10.0.0.${i}, 203.0.113.7`)).toBe(401);
    expect(await guess('10.0.0.99, 203.0.113.7')).toBe(429);
    expect(await guess('203.0.113.8')).toBe(401);
  } finally {
    behind.close();
    behind.closeAllConnections();
  }
});
