import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NostrClient } from '@/nostr/client';
import { parseContent } from '@/nostr/content';
import { Thread } from '@/nostr/thread';
import { replyTags } from '@/nostr/threads';
import { makeClient, relay, sleep, someone, until } from './helpers';
import type { MockRelay } from '../mock-relay/relay';

const open: NostrClient[] = [];
let r: MockRelay | undefined;
afterEach(async () => {
  vi.unstubAllGlobals();
  for (const c of open.splice(0)) await c.destroy();
  await r?.stop();
});
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const make = (extra = {}) => {
  const c = makeClient([r!.url], extra);
  open.push(c);
  return c;
};

describe('reactions from older apps', () => {
  it('to a reply are not mistaken for one to the first note', async () => {
    r = await relay();
    const [me, a] = [someone(), someone()];
    const root = a.sign(1, 'root', [], 1000);
    const reply = a.sign(1, 'reply', [['e', root.id, '', 'root']], 1001);
    const disliked = a.sign(1, 'meh', [], 1002);
    const old = me.sign(7, '+', [['e', root.id], ['p', a.pk], ['e', reply.id], ['p', a.pk]], 1003);
    const minus = me.sign(7, '-', [['e', disliked.id], ['p', a.pk]], 1003);
    const c = make();
    await c.start();
    await c.session.importSecret(hex(me.sk));
    for (const e of [root, reply, disliked, old, minus]) await c.ingest(e, r.url);
    const likes = (id: string) => r!.received.filter((e) => e.kind === 7 && e.tags[0]![1] === id).length;
    await c.actions.setLiked(root, true);
    await c.actions.setLiked(disliked, true);
    await until(() => likes(root.id) === 1 && likes(disliked.id) === 1);
    await c.actions.setLiked(root, false);
    await until(() => r!.received.some((e) => e.kind === 5));
    expect(r.received.find((e) => e.kind === 5)!.tags.filter((t) => t[0] === 'e')).toHaveLength(1);
    expect(c.store.has(old.id)).toBe(true);
    expect(c.noteStats(reply.id).liked).toBe(true);
  });
});

describe('replies', () => {
  it('that name only their parent show under it', async () => {
    r = await relay();
    const a = someone();
    const root = a.sign(1, 'root', [], 1000);
    const mid = a.sign(1, 'mid', [['e', root.id, '', 'root']], 1001);
    const odd = a.sign(1, 'odd', [['e', mid.id, '', 'reply']], 1002);
    [root, mid, odd].forEach((e) => r!.add(e));
    const c = make();
    await c.start();
    const t = new Thread(c, mid.id);
    const stop = t.start();
    await until(() => t.state.get().replies.length);
    expect(t.state.get().replies.map((x) => [x.event.content, x.depth])).toEqual([['odd', 0]]);
    stop();
  });
  it('do not call hundreds of strangers', () => {
    const [author, starter, friend] = [someone(), someone(), someone()];
    const crowd = Array.from({ length: 600 }, (_, i) => i.toString(16).padStart(64, '0'));
    const parent = author.sign(1, 'hi', [['e', 'ab'.repeat(32), '', 'root', starter.pk], ...crowd.map((p) => ['p', p])]);
    const people = replyTags(parent, undefined, { named: [friend.pk] }).flatMap((t) => (t[0] === 'p' ? [t[1]] : []));
    expect(people).toHaveLength(30);
    expect(people.slice(0, 3)).toEqual([author.pk, starter.pk, friend.pk]);
  });
});

it('a note known to be deleted is missing at once', async () => {
  r = await relay({ latency: 800 });
  const me = someone();
  const c = make();
  await c.start();
  await c.session.importSecret(hex(me.sk));
  const note = me.sign(1, 'gone', []);
  const t = new Thread(c, note.id);
  const stop = t.start();
  expect(t.state.get().status).toBe('loading');
  c.store.add(note);
  await until(() => t.state.get().focus);
  c.store.add(me.sign(5, '', [['e', note.id]]));
  c.store.flush();
  expect(t.state.get()).toMatchObject({ status: 'missing' });
  expect(t.state.get().focus).toBeUndefined();
  expect(new Thread(c, note.id).state.get().status).toBe('missing');
  // A stranger saying so proves nothing.
  const other = someone().sign(1, 'here');
  c.store.add(someone().sign(5, '', [['e', other.id]]));
  expect(new Thread(c, other.id).state.get().status).toBe('loading');
  stop();
});

it('direction overrides cannot disguise words', () => {
  expect(parseContent({ content: 'see \u202Eevil txt.exe\u202C \u2066ok\u2069', tags: [] }).text).toBe('see evil txt.exe ok');
});

describe('two tabs', () => {
  it('take turns, and build on what the other has just written', async () => {
    const queues = new Map<string, Promise<unknown>>();
    vi.stubGlobal('navigator', {
      onLine: true,
      locks: {
        request: (name: string, _o: object, run: () => Promise<unknown>) => {
          const p = (queues.get(name) ?? Promise.resolve()).catch(() => undefined).then(run);
          queues.set(name, p);
          return p;
        },
      },
    });
    r = await relay({ latency: 60 });
    const [me, a, b, old] = [someone(), someone().pk, someone().pk, someone().pk];
    r.add(me.sign(10002, '', [['r', r.url]], 900));
    r.add(me.sign(3, '', [['p', old]], 1000));
    const one = make();
    const two = make({ storage: one.config.storage });
    for (const c of [one, two]) {
      await c.start();
      await c.session.importSecret(hex(me.sk));
      await until(() => c.actions.contactsOf(me.pk).length === 1);
    }
    await sleep(200);
    await Promise.all([one.actions.follow([a]), two.actions.follow([b])]);
    await until(() => r!.received.filter((e) => e.kind === 3).length === 2);
    const last = r.received.filter((e) => e.kind === 3).sort((x, y) => y.created_at - x.created_at)[0]!;
    expect(last.tags.map((t) => t[1]).sort()).toEqual([old, a, b].sort());
  });
});

it('signing out leaves nothing with the name of the account', async () => {
  r = await relay();
  const me = someone();
  const c = make();
  await c.start();
  await c.session.importSecret(hex(me.sk));
  await c.db.set(`activity:seen:${me.pk}`, 1);
  await c.db.set('people-checked', []);
  await c.session.signOut();
  await until(async () => (await c.db.get(`activity:seen:${me.pk}`)) === undefined);
  // Something that was still at work.
  await c.db.set(`range:home:${me.pk}`, {});
  expect(await c.db.get(`range:home:${me.pk}`)).toBeUndefined();
  expect(await c.db.get('people-checked')).toEqual([]);
  await c.session.importSecret(hex(me.sk));
  await c.db.set(`activity:seen:${me.pk}`, 2);
  expect(await c.db.get(`activity:seen:${me.pk}`)).toBe(2);
});
