import { nsecEncode } from 'nostr-tools/nip19';
import { afterEach, describe, expect, it } from 'vitest';
import type { NostrClient } from '@/nostr/client';
import { crypt } from '@/nostr/crypto';
import { Session } from '@/nostr/session';
import type { NostrEvent } from '@/nostr/types';
import type { MockRelay } from '../mock-relay/relay';
import { makeClient, relay, sleep, someone, until, type Person } from './helpers';

/** What must never happen: losing someone's lists, accounts or notes, or mixing up two accounts. */

const cleanup: (() => unknown)[] = [];
const aRelay = async (o?: Parameters<typeof relay>[0]) => {
  const r = await relay(o);
  cleanup.unshift(() => r.stop());
  return r;
};
const aClient = (urls: string[], extra?: Parameters<typeof makeClient>[1]) => {
  const c = makeClient(urls, extra);
  cleanup.unshift(() => c.destroy());
  return c;
};
afterEach(async () => {
  for (const c of cleanup.splice(0)) await c();
});
const signIn = (c: NostrClient, p: Person) => c.session.importSecret(nsecEncode(p.sk));
const crowd = (n: number) => Array.from({ length: n }, () => ['p', someone().pk]);
const list = (r: MockRelay, pk: string, kind = 3) => [...r.events.values()].find((e) => e.kind === kind && e.pubkey === pk);
const people = (e: NostrEvent | undefined) => e?.tags.filter((t) => t[0] === 'p').length;
const old = () => Math.floor(Date.now() / 1000) - 1000;
const localStorageLike = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};

describe('own lists are never overwritten blindly', () => {
  it('refuses to edit when a connection that may hold the list stays silent', async () => {
    const [empty, slow] = [await aRelay(), await aRelay({ latency: 700 })];
    const me = someone();
    slow.add(me.sign(3, '', crowd(50), old()));
    const c = aClient([empty.url, slow.url], { relayOptions: { baseDelay: 30, maxDelay: 200, eoseMs: 200, okMs: 800 } });
    await signIn(c, me);
    await expect(c.actions.follow([someone().pk])).rejects.toThrow('did not answer, so nothing was changed');
    expect(empty.received).toEqual([]);
    expect(people(list(slow, me.pk))).toBe(50);
  });

  it('looks where the person writes before the first edit, and does not call the list ready before', async () => {
    const [main, home] = [await aRelay(), await aRelay({ latency: 150 })];
    const me = someone();
    main.add(me.sign(10002, '', [['r', home.url]], old()));
    home.add(me.sign(3, '', crowd(50), old()));
    const c = aClient([main.url]);
    await signIn(c, me);
    await c.start();
    let atReady: number | undefined;
    c.listsReadyFor.subscribe(() => (atReady ??= c.actions.contactsOf(me.pk).length));
    await c.actions.follow([someone().pk]);
    await until(() => people(list(home, me.pk)) === 51);
    expect(people(list(main, me.pk))).toBe(51);
    expect(atReady).toBe(50);
  });

  it('starts a list when every connection confirms that there is none', async () => {
    const [a, b] = [await aRelay(), await aRelay()];
    const me = someone();
    const c = aClient([a.url, b.url]);
    await signIn(c, me);
    await c.actions.follow([someone().pk]);
    await until(() => people(list(a, me.pk)) === 1 && people(list(b, me.pk)) === 1);
  });

  it('carries on with one dead connection when the list is found on another', async () => {
    const [a, b] = [await aRelay(), await aRelay()];
    const me = someone();
    a.add(me.sign(10002, '', [['r', a.url], ['r', b.url], ['r', 'ws://localhost:1']], old()));
    b.add(me.sign(3, '', crowd(5), old()));
    const c = aClient([a.url]);
    await signIn(c, me);
    await c.actions.follow([someone().pk]);
    await until(() => people(list(b, me.pk)) === 6);
  });

  it('does not take an account made here for untouched once its key has left', async () => {
    const r = await aRelay();
    const phone = aClient([r.url]);
    const pk = await phone.session.createAccount();
    await phone.actions.follow([someone().pk]);
    await until(() => people(list(r, pk)) === 1);
    const desktop = aClient([r.url]);
    await desktop.session.importSecret(await phone.session.exportSecret());
    await desktop.actions.follow(crowd(40).map((t) => t[1]!));
    await until(() => people(list(r, pk)) === 41);
    await phone.actions.follow([someone().pk]);
    await until(() => people(list(r, pk)) === 42);
  });

  it('includes what another device added a moment ago', async () => {
    const r = await aRelay();
    const me = someone();
    const [one, two] = [aClient([r.url]), aClient([r.url])];
    await signIn(one, me);
    await signIn(two, me);
    await one.actions.follow([someone().pk]);
    await until(() => people(list(r, me.pk)) === 1);
    await two.actions.follow(crowd(30).map((t) => t[1]!));
    await until(() => people(list(r, me.pk)) === 31);
    await one.actions.follow([someone().pk]);
    await until(() => people(list(r, me.pk)) === 32);
  });

  it('hears about edits elsewhere, and then needs no question before its own', async () => {
    const r = await aRelay();
    const me = someone();
    r.add(me.sign(3, '', crowd(2), old()));
    const c = aClient([r.url]);
    await signIn(c, me);
    await c.start();
    await until(() => c.listsReadyFor.get() === me.pk);
    await sleep(100);
    r.add(me.sign(3, '', crowd(9)));
    await until(() => c.actions.contactsOf(me.pk).length === 9);
    const asked = r.requests.length;
    await c.actions.follow([someone().pk]);
    expect(r.requests.length).toBe(asked);
    await until(() => people(list(r, me.pk)) === 10);
  });

  it('keeps the version it replaced and can put it back', async () => {
    const r = await aRelay();
    const me = someone();
    r.add(me.sign(3, 'x', crowd(4), old()));
    const c = aClient([r.url]);
    await signIn(c, me);
    await c.actions.editList(3, () => []);
    await until(() => people(list(r, me.pk)) === 0);
    const [backup] = await c.own.backups(3);
    expect(people(backup!.event)).toBe(4);
    await c.actions.restoreList(backup!.event);
    await until(() => people(list(r, me.pk)) === 4);
  });

  it('adds one connection or one inbox to a list that was not loaded yet', async () => {
    const r = await aRelay();
    const me = someone();
    r.add(me.sign(10002, '', [['r', r.url], ['r', 'wss://two.example', 'read'], ['odd', '1']], old()));
    r.add(me.sign(10050, '', [['relay', 'wss://a.example'], ['relay', 'wss://b.example']], old()));
    const c = aClient([r.url]);
    await signIn(c, me);
    await c.actions.changeRelay('wss://new.example', { read: true, write: true });
    await until(() => list(r, me.pk, 10002)?.tags.length === 4);
    expect(list(r, me.pk, 10002)!.tags).toEqual([['r', r.url], ['r', 'wss://two.example', 'read'], ['odd', '1'], ['r', 'wss://new.example']]);
    expect(await c.actions.turnOnMessages()).toBeNull();
    await c.actions.changeDmRelay('wss://c.example', true);
    await until(() => list(r, me.pk, 10050)?.tags.length === 3);
    await c.actions.changeDmRelay('wss://a.example', false);
    await c.actions.changeDmRelay('wss://b.example', false);
    await expect(c.actions.changeDmRelay('wss://c.example', false)).rejects.toThrow('Keep at least one');
    await c.actions.changeRelay('wss://new.example', null);
    await expect(c.actions.changeRelay(r.url, null)).rejects.toThrow('for posting');
  });
});

describe('two accounts stay apart', () => {
  it('never signs the list of one account with the key of another', async () => {
    const r = await aRelay({ latency: 150 });
    const [a, b] = [someone(), someone()];
    r.add(a.sign(3, '', crowd(5), old()));
    r.add(b.sign(3, '', crowd(60), old()));
    const c = aClient([r.url]);
    await signIn(c, b);
    await signIn(c, a);
    const edit = c.actions.follow([someone().pk]);
    const like = c.actions.setLiked(someone().sign(1, 'n'), true);
    setTimeout(() => c.session.switchTo(b.pk), 60);
    await expect(edit).rejects.toThrow('switched accounts');
    await like;
    await sleep(500);
    expect([people(list(r, a.pk)), people(list(r, b.pk))]).toEqual([5, 60]);
    expect(c.actions.overlay.get()).toEqual({});
    expect(r.received.every((e) => e.pubkey === a.pk && e.kind === 7)).toBe(true);
  });

  it('signs in to a relay again after switching', async () => {
    const r = await aRelay({ requireAuth: true });
    const c = aClient([r.url]);
    const a = await c.session.createAccount();
    await c.fetch([{ kinds: [1] }]);
    const b = await c.session.createAccount();
    await c.fetch([{ kinds: [1059], '#p': [b] }]);
    expect(r.authenticated).toEqual([a, b]);
  });
});

describe('two tabs share one list of accounts', () => {
  it('keeps what the other tab added, and does not bring back what it removed', async () => {
    const st = localStorageLike();
    const [one, two] = [new Session('k', st), new Session('k', st)];
    const x = await one.createAccount();
    const y = await two.createAccount();
    one.markBackedUp();
    const all = () => new Session('k', st).state.get().accounts.map((a) => a.pubkey).sort();
    expect(all()).toEqual([x, y].sort());
    expect(new Session('k', st).state.get().accounts.find((a) => a.pubkey === x)!.backedUp).toBe(true);
    await two.signOut(x);
    one.markBackedUp();
    expect(all()).toEqual([y]);
    // Signing in again after signing out works.
    const again = someone();
    await one.importSecret(nsecEncode(again.sk));
    await one.signOut();
    await one.importSecret(nsecEncode(again.sk));
    expect(all()).toContain(again.pk);
  });
  it('finds keys that the list lost, also when it is not empty', async () => {
    const st = localStorageLike();
    const s = new Session('k', st);
    const x = await s.createAccount();
    const lost = await crypt.createKey();
    const out = await s.createAccount();
    await s.signOut(out);
    s.switchTo(x);
    const next = new Session('k', st);
    await next.recover();
    const accounts = next.state.get().accounts.map((a) => a.pubkey);
    expect(accounts).toEqual(expect.arrayContaining([x, lost]));
    expect(accounts).not.toContain(out);
    expect(next.pubkey).toBe(x);
  });
});

describe('relays that misbehave', () => {
  it('a forgery under a real id does not take the real one down with it', async () => {
    const c = aClient([(await aRelay()).url]);
    const e = someone().sign(1, 'real');
    const [bad, good] = await Promise.all([c.ingest({ ...e, content: 'forged' }), c.ingest(e)]);
    expect([bad, good]).toEqual([false, true]);
    expect(c.store.get(e.id)!.content).toBe('real');
  });

  it('opens a subscription again that the relay closed, unless it was refused', async () => {
    const r = await aRelay();
    const c = aClient([r.url]);
    cleanup.unshift(c.live([{ kinds: [1] }]));
    await until(() => r.requests.length === 1);
    await sleep(30);
    r.closeSubs('error: shutting down idle subscription');
    await until(() => r.requests.length === 2);
    const e = someone().sign(1, 'later');
    r.add(e);
    await until(() => c.store.has(e.id));
    r.closeSubs('blocked: go away');
    await sleep(400);
    expect(r.requests.length).toBe(2);
  });

  it('takes a like back everywhere it went', async () => {
    const [mine, theirs] = [await aRelay(), await aRelay()];
    const author = someone();
    mine.add(author.sign(10002, '', [['r', theirs.url]]));
    const c = aClient([mine.url]);
    await c.session.createAccount();
    await c.fetch([{ kinds: [10002], authors: [author.pk] }]);
    const note = author.sign(1, 'n');
    await c.actions.setLiked(note, true);
    await until(() => [...theirs.events.values()].some((e) => e.kind === 7));
    await c.actions.setLiked(note, false);
    await until(() => theirs.received.some((e) => e.kind === 5) && ![...theirs.events.values()].some((e) => e.kind === 7));
  });

  it('remembers deletions after a restart, whatever the relay does', async () => {
    const r = await aRelay({ refuse: (e) => (e.kind === 5 ? 'blocked: no deletions' : null) });
    const c1 = aClient([r.url]);
    await c1.session.createAccount();
    const note = await c1.actions.post({ content: 'oops' });
    await until(() => r.events.has(note.id));
    await c1.actions.remove([note]);
    await c1.destroy();
    const c2 = aClient([r.url], { storage: c1.config.storage });
    c2.session.state.set(c1.session.state.get());
    await c2.start();
    await c2.fetch([{ ids: [note.id] }]);
    expect(r.events.has(note.id)).toBe(true);
    expect(c2.store.has(note.id)).toBe(false);
  });
});
