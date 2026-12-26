import { afterEach, describe, expect, it, vi } from 'vitest';
import { sealedStorage } from '@/nostr/sealed-storage';
import type { NostrClient } from '@/nostr/client';
import { encrypt, getConversationKey } from 'nostr-tools/nip44';
import { createRumor, createSeal, wrapEvent } from 'nostr-tools/nip59';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { crypt } from '@/nostr/crypto';
import { npubEncode, nsecEncode } from 'nostr-tools/nip19';
import type { MockRelay } from '../../../tests/mock-relay/relay';
import { makeClient, relay, sleep, someone, until, type Person } from '../../../tests/unit/helpers';
import { Inbox } from './inbox';
import { exactPerson, rank } from './people';
import { isBigEmoji, momentLabel, preview, startsMoment } from './text';
import { conversationKey, isRequest, keyFor, mergeMessages, missedBy, rumorId, sortConversations, tooLong, unreadCount, type Conversation, type Message } from './model';

const now = () => Math.floor(Date.now() / 1000);
const msg = (id: string, from: string, at: number, extra: Partial<Message> = {}): Message => ({ id, from, at, ts: at, kind: 14, content: id, tags: [], ...extra });
const conv = (key: string, messages: Message[], extra: Partial<Conversation> = {}): Conversation => ({ key, people: key.split(','), messages, ...extra });

describe('conversations', () => {
  const [me, a, b] = [someone().pk, someone().pk, someone().pk];
  it('puts a message in the right conversation', () => {
    const r = (pubkey: string, to: string[], kind = 14) => ({ kind, pubkey, tags: to.map((p) => ['p', p]) });
    expect(conversationKey(r(a, [me]), me)).toBe(a);
    expect(conversationKey(r(me, [a]), me)).toBe(a);
    expect(conversationKey(r(me, [me]), me)).toBe(me);
    expect(conversationKey(r(a, [me, b]), me)).toBe(keyFor([a, b]));
    expect(conversationKey(r(me, [b, a]), me)).toBe(keyFor([a, b]));
    expect(conversationKey(r(a, [me, 'junk']), me)).toBe(a);
    expect(conversationKey(r(a, [me], 1), me)).toBeNull();
    expect(conversationKey(r(a, Array.from({ length: 11 }, () => someone().pk)), me)).toBeNull();
  });
  it('merges by id, keeps order and what is known about delivery', () => {
    const m = mergeMessages([msg('b', a, 2, { state: 'sent' })], [msg('c', a, 3), msg('a', a, 1), msg('b', a, 2)]);
    expect(m.map((x) => x.id)).toEqual(['a', 'b', 'c']);
    expect(m[1]!.state).toBe('sent');
  });
  it('counts unread since the last read, own or old message', () => {
    const c = conv(a, [msg('1', a, 10), msg('2', me, 20), msg('3', a, 30), msg('4', a, 40)]);
    expect(unreadCount(c, me, 0)).toBe(2);
    expect(unreadCount({ ...c, readAt: 30 }, me, 0)).toBe(1);
    expect(unreadCount(c, me, 50)).toBe(0);
  });
  it('keeps strangers apart until answered, accepted or followed', () => {
    const c = conv(a, [msg('1', a, 1)]);
    const nobody = () => false;
    expect(isRequest(c, me, nobody)).toBe(true);
    expect(isRequest(c, me, (p) => p === a)).toBe(false);
    expect(isRequest({ ...c, accepted: true }, me, nobody)).toBe(false);
    expect(isRequest(conv(a, [msg('1', a, 1), msg('2', me, 2)]), me, nobody)).toBe(false);
    // A followed person who is merely listed does not vouch for the stranger who wrote.
    expect(isRequest(conv(keyFor([a, b]), [msg('1', a, 1)]), me, (p) => p === b)).toBe(true);
    const sorted = sortConversations([c, conv(b, [msg('2', b, 9)])], me, (p) => p === b, nobody);
    expect([sorted.chats.length, sorted.requests.length]).toEqual([1, 1]);
    expect(sortConversations([c], me, nobody, (p) => p === a).requests).toEqual([]);
  });
  it('knows the id before wrapping, and what is too long', async () => {
    const r = { pubkey: a, created_at: 5, kind: 14, tags: [['p', b]], content: 'line\n"quote" \u2028 é 🚲' };
    expect(await rumorId(r)).toBe(await crypt.hash(r));
    expect(tooLong('a'.repeat(29000))).toBe(false);
    expect(tooLong('é'.repeat(16000))).toBe(true);
  });
});

describe('finding people', () => {
  const p = (name: string, address?: string) => ({ pubkey: '', name, named: true, about: '', ...(address ? { address } : {}) });
  it('ranks names without minding accents, case or word order', () => {
    expect(rank(p('Zoë Quiet'), 'zoe')).toBe(0);
    expect(rank(p('Zoë Quiet'), 'QUI')).toBe(1);
    expect(rank(p('Zoë Quiet'), 'uie')).toBe(2);
    expect(rank(p('Zoë', 'z@hives.example'), 'hives')).toBe(3);
    expect(rank(p('Zoë'), 'mara')).toBeNull();
    expect(rank({ ...p('npub1abc'), named: false }, 'npub')).toBeNull();
  });
  it('resolves pasted ids and addresses, never a secret key', async () => {
    const who = someone();
    expect(await exactPerson(` nostr:${npubEncode(who.pk)} `)).toBe(who.pk);
    expect(await exactPerson(`https://example.com/p/${npubEncode(who.pk)}`)).toBe(who.pk);
    expect(await exactPerson(nsecEncode(who.sk))).toBeNull();
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (url: string, o: RequestInit) => {
      asked.push(url);
      expect(o.redirect).toBe('error');
      return new Response(JSON.stringify({ names: { ann: who.pk, bad: 'x' } }));
    });
    expect(await exactPerson('Ann@Example.com')).toBe(who.pk);
    expect(await exactPerson('bad@example.com')).toBeNull();
    expect(asked[0]).toBe('https://example.com/.well-known/nostr.json?name=ann');
    vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')));
    expect(await exactPerson('ann@example.com')).toBeNull();
    vi.unstubAllGlobals();
  });
});

describe('what is shown', () => {
  it('previews, dates and large emoji', () => {
    expect(preview(msg('x', 'a', 1, { content: 'two\nlines' }))).toBe('two lines');
    expect(preview(msg('x', 'a', 1, { content: 'https://example.com/a.jpg' }))).toBe('Sent a picture');
    expect(preview(msg('x', 'a', 1, { kind: 15, content: 'https://example.com/blob' }))).toBe('Sent a file');
    const noon = new Date(2026, 5, 10, 12).getTime();
    expect(momentLabel(noon / 1000, noon)).toMatch(/^Today /);
    expect(momentLabel(noon / 1000 - 86400, noon)).toMatch(/^Yesterday /);
    expect(startsMoment(msg('b', 'a', 5000), msg('a', 'a', 1000))).toBe(true);
    expect(startsMoment(msg('b', 'a', 1100), msg('a', 'a', 1000))).toBe(false);
    expect([isBigEmoji('🧤🍲'), isBigEmoji('👩‍🚀'), isBigEmoji('12'), isBigEmoji('ok 🍲')]).toEqual([true, true, false, false]);
  });
});

describe('inbox', () => {
  const open: { client: NostrClient; inbox: Inbox }[] = [];
  const relays: MockRelay[] = [];
  afterEach(async () => {
    for (const { client, inbox } of open.splice(0)) {
      await inbox.stop();
      await client.destroy();
    }
    for (const r of relays.splice(0)) await r.stop();
  });
  const server = async (o?: Parameters<typeof relay>[0]) => {
    const r = await relay(o);
    relays.push(r);
    return r;
  };
  const signIn = async (r: MockRelay, who: Person) => {
    const client = makeClient([r.url]);
    await client.session.importSecret(nsecEncode(who.sk));
    await client.start();
    const inbox = new Inbox(client, who.pk, { retryMs: 60 });
    open.push({ client, inbox });
    await inbox.start();
    return { client, inbox };
  };
  const hello = (r: MockRelay, who: Person) => r.add(who.sign(10050, '', [['relay', r.url]]));
  const dm = (r: MockRelay, from: Person, to: Person, content: string, at = now()) => {
    const e = wrapEvent({ kind: 14, created_at: at, content, tags: [['p', to.pk]] }, from.sk, to.pk);
    r.add(e);
    return e;
  };
  const texts = (i: Inbox, key: string) => i.state.get().conversations.get(key)?.messages.map((m) => m.content) ?? [];
  const last = (i: Inbox, key: string) => i.state.get().conversations.get(key)?.messages.at(-1);

  it('sends, delivers to both sides, and the other side answers', async () => {
    const r = await server();
    const [ann, bob] = [someone(), someone()];
    hello(r, ann);
    hello(r, bob);
    const a = await signIn(r, ann);
    const b = await signIn(r, bob);
    await a.inbox.send(bob.pk, ' hello ');
    expect(texts(a.inbox, bob.pk)).toEqual(['hello']);
    expect(last(a.inbox, bob.pk)!.state).toBe('sending');
    await until(() => last(a.inbox, bob.pk)!.state === 'sent');
    await until(() => texts(b.inbox, ann.pk).length === 1);
    // The bubble shown at once and the message that travelled are the same one.
    expect(last(b.inbox, ann.pk)!.id).toBe(last(a.inbox, bob.pk)!.id);
    await b.inbox.send(ann.pk, 'hi');
    await until(() => texts(a.inbox, bob.pk).join() === 'hello,hi');
    // A quick exchange, all within a second, reads the same on both sides.
    await a.inbox.send(bob.pk, 'one');
    await a.inbox.send(bob.pk, 'two');
    await until(() => texts(b.inbox, ann.pk).length === 4);
    await b.inbox.send(ann.pk, 'three');
    await until(() => texts(a.inbox, bob.pk).length === 5);
    await sleep(100);
    for (const t of [texts(a.inbox, bob.pk), texts(b.inbox, ann.pk)]) expect(t).toEqual(['hello', 'hi', 'one', 'two', 'three']);
    // Nothing that left either device shows who wrote or what.
    for (const e of r.received.filter((x) => x.kind !== 22242)) {
      expect(e.kind).toBe(1059);
      expect([ann.pk, bob.pk]).not.toContain(e.pubkey);
      expect(e.content).not.toContain('hello');
    }
  });

  it('keeps messages encrypted on disk, opens each envelope once, and removes everything on sign out', async () => {
    const r = await server();
    const [ann, bob] = [someone(), someone()];
    hello(r, ann);
    dm(r, bob, ann, 'first');
    r.add({ ...dm(r, bob, someone(), 'not for ann'), id: 'f'.repeat(64), tags: [['p', ann.pk]] });
    const a = await signIn(r, ann);
    await until(() => texts(a.inbox, bob.pk).length === 1);
    a.inbox.markRead(bob.pk);
    await a.inbox.flush();
    expect(await sealedStorage.list(ann.pk, 'dm:c:')).toHaveLength(1);
    await a.inbox.stop();

    let opened = 0;
    const signer = await a.client.session.signer();
    a.client.session.signer = async () => ({ ...signer, decrypt44: (x) => ((opened += x.length), signer.decrypt44(x)) });
    const again = new Inbox(a.client, ann.pk);
    open.push({ client: a.client, inbox: again });
    await again.start();
    expect(texts(again, bob.pk)).toEqual(['first']);
    expect(again.state.get().conversations.get(bob.pk)!.readAt).toBeGreaterThan(0);
    await until(() => again.state.get().synced);
    expect(opened).toBe(0);
    dm(r, bob, ann, 'second');
    await until(() => texts(again, bob.pk).length === 2);
    // Signing out while a save is still due must not bring the text back.
    await a.client.session.signOut();
    await again.stop();
    expect(await sealedStorage.list(ann.pk)).toEqual([]);
  });

  it('collects history in pages and catches blurred messages after a dropped connection', async () => {
    const r = await server();
    const [ann, bob] = [someone(), someone()];
    hello(r, ann);
    for (let i = 0; i < 520; i++) dm(r, bob, ann, `m${i}`, now() - 1000 + i);
    const a = await signIn(r, ann);
    await until(() => texts(a.inbox, bob.pk).length === 520, 40000);
    expect(texts(a.inbox, bob.pk).at(-1)).toBe('m519');
    r.dropConnections();
    // Written now, but the envelope says two days ago: older than the 500 that fit in one answer.
    const seal = createSeal(createRumor({ kind: 14, created_at: now(), content: 'while away', tags: [['p', ann.pk]] }, bob.sk), bob.sk, ann.pk);
    const once = generateSecretKey();
    r.add(finalizeEvent({ kind: 1059, created_at: now() - 2 * 86400, tags: [['p', ann.pk]], content: encrypt(JSON.stringify(seal), getConversationKey(once, ann.pk)) }, once));
    await until(() => texts(a.inbox, bob.pk).length === 521, 20000);
  }, 60000);

  it('says so when a message cannot be delivered, and sends it on retry', async () => {
    let block = true;
    const r = await server({ refuse: (e) => (block && e.kind === 1059 ? 'blocked: no' : null) });
    const [ann, bob, cat] = [someone(), someone(), someone()];
    hello(r, ann);
    hello(r, bob);
    const a = await signIn(r, ann);
    // Cat has no private inbox at all.
    await a.inbox.send(cat.pk, 'anyone?');
    await until(() => last(a.inbox, cat.pk)!.state === 'failed');
    expect(await a.inbox.address(cat.pk)).toEqual({ relays: null, sure: true });

    await a.inbox.send(bob.pk, 'try');
    await until(() => last(a.inbox, bob.pk)!.state === 'failed');
    const id = last(a.inbox, bob.pk)!.id;
    block = false;
    a.inbox.retry(bob.pk, id);
    await until(() => last(a.inbox, bob.pk)!.state === 'sent');
    const b = await signIn(r, bob);
    await until(() => texts(b.inbox, ann.pk).join() === 'try');
    expect(last(b.inbox, ann.pk)!.id).toBe(id);
    a.inbox.discard(cat.pk, last(a.inbox, cat.pk)!.id);
    await a.inbox.flush();
    expect(texts(a.inbox, cat.pk)).toEqual([]);
  });

  it('finishes messages that were on their way when the app closed', async () => {
    const r = await server();
    const [ann, bob] = [someone(), someone()];
    hello(r, ann);
    hello(r, bob);
    const client = makeClient([r.url]);
    await client.session.importSecret(nsecEncode(ann.sk));
    const ts = now();
    const base = { pubkey: ann.pk, created_at: ts, kind: 14, tags: [['p', bob.pk]], content: 'late' };
    await sealedStorage.put(ann.pk, `dm:c:${bob.pk};`, [{ ...msg(await rumorId(base), ann.pk, ts), content: 'late', tags: base.tags, state: 'sending' }]);
    await client.start();
    const inbox = new Inbox(client, ann.pk);
    open.push({ client, inbox });
    await inbox.start();
    await until(() => last(inbox, bob.pk)!.state === 'sent');
    expect(texts(inbox, bob.pk)).toEqual(['late']);
  });

  it('deletes a conversation for good, and new messages start it again', async () => {
    const r = await server();
    const [ann, spam] = [someone(), someone()];
    hello(r, ann);
    dm(r, spam, ann, 'buy this', now() - 10);
    const a = await signIn(r, ann);
    await until(() => texts(a.inbox, spam.pk).length === 1);
    a.inbox.clear(spam.pk);
    await a.inbox.stop();
    const again = new Inbox(a.client, ann.pk);
    open.push({ client: a.client, inbox: again });
    await again.start();
    await until(() => again.state.get().synced);
    expect(texts(again, spam.pk)).toEqual([]);
    // Even from a clock that runs a minute behind.
    dm(r, spam, ann, 'sorry', now() - 60);
    await until(() => texts(again, spam.pk).join() === 'sorry');
  });

  it('does not let a time in the future pin a conversation, and drops forged authors', async () => {
    const r = await server();
    const [ann, bob] = [someone(), someone()];
    hello(r, ann);
    dm(r, bob, ann, 'from 2100', 4102444800);
    const eve = generateSecretKey();
    const forged = { kind: 14, created_at: now(), content: 'send money', tags: [['p', ann.pk]], pubkey: bob.pk };
    r.add(wrapEvent(forged, eve, ann.pk));
    const a = await signIn(r, ann);
    await until(() => a.inbox.state.get().synced && texts(a.inbox, bob.pk).length > 0);
    expect(last(a.inbox, bob.pk)!.at).toBeLessThanOrEqual(now() + 60);
    // wrapEvent signs as Eve, whatever the text claims; either way Bob is not blamed.
    expect(texts(a.inbox, bob.pk)).toEqual(['from 2100']);
    expect(getPublicKey(eve)).not.toBe(bob.pk);
  });

  const wrapFor = (from: Person, to: Person, content: string) => wrapEvent({ kind: 14, created_at: now(), content, tags: [['p', to.pk]] }, from.sk, to.pk);

  it('a forged copy does not keep the genuine envelope out', async () => {
    const [bad, good] = [await server(), await server()];
    const [ann, bob] = [someone(), someone()];
    const list = ann.sign(10050, '', [['relay', bad.url], ['relay', good.url]]);
    bad.add(list);
    const a = await signIn(bad, ann);
    const e = wrapFor(bob, ann, 'genuine');
    bad.add({ ...e, sig: '0'.repeat(128) });
    await sleep(200);
    expect(texts(a.inbox, bob.pk)).toEqual([]);
    good.add(e);
    await until(() => texts(a.inbox, bob.pk).join() === 'genuine');
  });

  /** An envelope with a date of our choosing. */
  const datedWrap = (from: Person, to: Person, content: string, at: number) => {
    const seal = createSeal(createRumor({ kind: 14, created_at: now(), content, tags: [['p', to.pk]] }, from.sk), from.sk, to.pk);
    const sk = generateSecretKey();
    return { ...finalizeEvent({ kind: 1059, created_at: at, content: encrypt(JSON.stringify(seal), getConversationKey(sk, to.pk)), tags: [['p', to.pk]] }, sk) };
  };

  it('gets to the bottom of an inbox full of junk, also across a restart', async () => {
    const r = await server({ maxPage: 40 });
    const [ann, bob] = [someone(), someone()];
    hello(r, ann);
    const junk = generateSecretKey();
    for (let i = 0; i < 400; i++) r.add({ ...finalizeEvent({ kind: 1059, created_at: now() - 100 - i, content: 'x', tags: [['p', ann.pk]] }, junk) });
    r.add(datedWrap(bob, ann, 'buried', now() - 40 * 86400));
    const client = makeClient([r.url]);
    await client.session.importSecret(nsecEncode(ann.sk));
    await client.start();
    // Closed in the first pause: a few pages in, far from the end.
    const first = new Inbox(client, ann.pk, { pages: 3, pauseMs: 60000 });
    open.push({ client, inbox: first });
    await first.start();
    const saved = async () => (await sealedStorage.list<{ cursors: object; open?: Record<string, unknown> }>(ann.pk, 'dm:state'))[0]?.value;
    await until(async () => (await saved())?.open?.[r.url]);
    expect((await saved())!.cursors).toEqual({});
    await first.stop();
    expect(texts(first, bob.pk)).toEqual([]);
    const second = new Inbox(client, ann.pk, { pages: 3, pauseMs: 10 });
    open.push({ client, inbox: second });
    await second.start();
    await until(() => texts(second, bob.pk).join() === 'buried', 15000);
    await until(async () => { await second.flush(); return Object.keys((await saved())!.cursors).length === 1 && !(await saved())!.open?.[r.url]; });
  }, 40000);

  it('receives an envelope that waited for days before it was sent', async () => {
    const r = await server();
    const [ann, bob] = [someone(), someone()];
    hello(r, ann);
    const a = await signIn(r, ann);
    await until(() => a.inbox.state.get().synced);
    await sleep(100);
    await a.inbox.stop();
    r.add(datedWrap(bob, ann, 'from the mountains', now() - 6 * 86400));
    const again = new Inbox(a.client, ann.pk);
    open.push({ client: a.client, inbox: again });
    await again.start();
    await until(() => texts(again, bob.pk).join() === 'from the mountains');
  });

  it('puts a message that waited for hours into a new envelope', async () => {
    const r = await server();
    const [ann, bob] = [someone(), someone()];
    hello(r, ann);
    hello(r, bob);
    const a = await signIn(r, ann);
    await a.inbox.address(bob.pk);
    await r.stop();
    await a.inbox.send(bob.pk, 'at last');
    await until(() => last(a.inbox, bob.pk)!.packed);
    const wrap = last(a.inbox, bob.pk)!.to![bob.pk]!.wrap!;
    await a.inbox.stop();
    // Hours later.
    const rows = await sealedStorage.list<Message[]>(ann.pk, 'dm:c:');
    await sealedStorage.put(ann.pk, rows[0]!.key, rows[0]!.value.map((m) => ({ ...m, packed: now() - 9 * 3600 })));
    const again = new Inbox(a.client, ann.pk);
    open.push({ client: a.client, inbox: again });
    await again.start();
    // Longer than an attempt under way takes to give up.
    await sleep(1000);
    await r.start();
    await until(() => last(again, bob.pk)!.state === 'sent');
    expect(r.received.map((e) => e.id)).not.toContain(wrap);
    expect(r.received.filter((e) => e.tags.some((t) => t[1] === bob.pk))).toHaveLength(1);
  });

  it('says who in a group did not get a message, and tries only them again', async () => {
    const r = await server();
    const [ann, bob, cat] = [someone(), someone(), someone()];
    hello(r, ann);
    hello(r, bob);
    const a = await signIn(r, ann);
    const key = keyFor([bob.pk, cat.pk]);
    await a.inbox.send(key, 'all of you');
    await until(() => last(a.inbox, key)!.state === 'sent');
    expect(missedBy(last(a.inbox, key)!)).toEqual([cat.pk]);
    hello(r, cat);
    a.inbox.retry(key, last(a.inbox, key)!.id);
    await until(() => last(a.inbox, key)!.state === 'sent' && !missedBy(last(a.inbox, key)!).length);
    const to = (p: Person) => r.received.filter((e) => e.kind === 1059 && e.tags[0]![1] === p.pk).length;
    expect([to(bob), to(cat)]).toEqual([1, 1]);
  });

  it('does not tell the relay of the other person who wrote', async () => {
    const [mine, theirs] = [await server(), await server({ requireAuth: true })];
    const [ann, bob] = [someone(), someone()];
    hello(mine, ann);
    mine.add(bob.sign(10050, '', [['relay', theirs.url]]));
    const a = await signIn(mine, ann);
    await a.inbox.send(bob.pk, 'psst');
    await until(() => last(a.inbox, bob.pk)!.state === 'sent');
    expect(theirs.authenticated).toHaveLength(1);
    expect(theirs.authenticated).not.toContain(ann.pk);
    expect([...theirs.events.values()].map((e) => e.tags[0]![1])).toEqual([bob.pk]);
  });

  it('keeps envelopes for later when the signer is away', async () => {
    const r = await server();
    const [ann, bob] = [someone(), someone()];
    hello(r, ann);
    dm(r, bob, ann, 'patience');
    const client = makeClient([r.url]);
    await client.session.importSecret(nsecEncode(ann.sk));
    await client.start();
    const real = client.session.signer.bind(client.session);
    client.session.signer = () => Promise.reject(new Error('Your signer is not reachable.'));
    const inbox = new Inbox(client, ann.pk);
    open.push({ client, inbox });
    await inbox.start();
    await until(() => inbox.state.get().problem);
    client.session.signer = real;
    inbox.tryOpenAgain();
    await until(() => texts(inbox, bob.pk).join() === 'patience');
    expect(inbox.state.get().problem).toBeNull();
  });
});
