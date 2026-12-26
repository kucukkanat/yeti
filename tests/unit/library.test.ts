import { afterEach, describe, expect, it } from 'vitest';
import type { NostrClient } from '@/nostr/client';
import { readPoll, tally } from '@/nostr/polls';
import { isEmoji, readReaction } from '@/nostr/reactions';
import type { NostrEvent } from '@/nostr/types';
import { gather } from '@/features/feed/ReactionsScreen';
import { encryptFile, openFile, readFile, sentWhat } from '@/features/messages/files';
import type { MockRelay } from '../mock-relay/relay';
import { makeClient, relay, someone, until, type Person } from './helpers';

let c: NostrClient | undefined;
let rs: MockRelay[] = [];
afterEach(async () => {
  await c?.destroy();
  c = undefined;
  for (const r of rs) await r.stop();
  rs = [];
});
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
async function signedIn(lists: (me: Person, url: string) => NostrEvent[] = () => []) {
  const r = await relay();
  rs.push(r);
  const me = someone();
  r.add(me.sign(10002, '', [['r', r.url]]));
  lists(me, r.url).forEach((e) => r.add(e));
  c = makeClient([r.url]);
  await c.start();
  await c.session.importSecret(hex(me.sk));
  await until(() => c!.own.confirmed.get().has(10003));
  return { r, me, c };
}
const sent = (r: MockRelay, kind: number) => r.received.filter((e) => e.kind === kind);

describe('reactions', () => {
  it('tells one emoji from words', () => {
    for (const e of ['😂', '👍🏽', '👩‍👩‍👧‍👦', '🇳🇱', '❤️', '5️⃣']) expect(isEmoji(e), e).toBe(true);
    for (const e of ['', '+', 'a', '5', 'ok 👍', '😂😂', '#']) expect(isEmoji(e), e).toBe(false);
    expect(readReaction({ content: '+', tags: [] })).toBeNull();
    expect(readReaction({ content: '❤️', tags: [] })).toBeNull();
    expect(readReaction({ content: ':cat:', tags: [['emoji', 'cat', 'https://a.example/c.png']] })).toEqual({ text: ':cat:', url: 'https://a.example/c.png' });
    expect(readReaction({ content: ':cat:', tags: [['emoji', 'cat', 'javascript:1']] })).toBeNull();
  });
  it('shows another emoji at once, although the numbers stay the same', async () => {
    const { c } = await signedIn();
    const note = someone().sign(1, 'hello');
    const fan = someone();
    await c.ingest(note);
    const about = [['e', note.id], ['p', note.pubkey]];
    const first = fan.sign(7, '🔥', about);
    await c.ingest(first);
    let told = 0;
    const off = c.watchStats(note.id, () => told++);
    const before = c.noteStats(note.id);
    expect(before.emoji).toMatchObject([{ text: '🔥', count: 1 }]);
    // Nothing new, nothing drawn again.
    expect(c.noteStats(note.id)).toBe(before);
    await c.ingest(fan.sign(7, '😂', about));
    await c.ingest(fan.sign(5, '', [['e', first.id]]));
    await until(() => told > 0);
    await until(() => c.noteStats(note.id).emoji[0]?.text === '😂');
    expect(c.noteStats(note.id)).toMatchObject({ likes: 1, emoji: [{ text: '😂', count: 1 }] });
    off();
  });
  it('replaces a heart with an emoji and takes it back', async () => {
    const { r, me, c } = await signedIn();
    const note = someone().sign(1, 'hello');
    await c.ingest(note);
    const off = c.watchStats(note.id, () => undefined);
    await c.actions.setLiked(note, true);
    await c.actions.react(note, '🔥');
    expect(c.noteStats(note.id)).toMatchObject({ likes: 1, liked: true, mine: { text: '🔥' }, emoji: [{ text: '🔥', count: 1 }] });
    await until(() => sent(r, 5).length === 1);
    expect([...r.events.values()].filter((e) => e.kind === 7 && e.pubkey === me.pk).map((e) => e.content)).toEqual(['🔥']);
    await c.actions.setLiked(note, false);
    expect(c.noteStats(note.id)).toMatchObject({ likes: 0, liked: false, emoji: [] });
    off();
  });
  it('lists each person once', () => {
    const [a, b] = [someone(), someone()];
    const note = a.sign(1, 'x');
    const e = [['e', note.id]];
    const got = gather([a.sign(7, '+', e, 10), a.sign(7, '🔥', e, 20), b.sign(7, '-', e), b.sign(6, '', e), b.sign(7, '+', [['e', note.id], ['e', '0'.repeat(64)]])], note.id, () => false);
    expect(got).toEqual({ likes: [[a.pk, { text: '🔥' }]], reposts: [b.pk] });
  });
});

describe('polls', () => {
  it('counts one vote per person, the last in time', () => {
    const [me, b, d] = [someone(), someone(), someone()];
    const p = me.sign(1068, 'Tea?', [['option', 'y', 'Yes'], ['option', 'n', 'No'], ['polltype', 'singlechoice'], ['endsAt', '100']]);
    const poll = readPoll(p)!;
    expect(poll).toMatchObject({ multiple: false, endsAt: 100, options: [{ id: 'y', label: 'Yes' }, { id: 'n', label: 'No' }] });
    const v = (who: Person, at: number, ...o: string[]) => who.sign(1018, '', [['e', p.id], ...o.map((x) => ['response', x])], at);
    const t = tally(poll, [v(me, 10, 'y'), v(b, 10, 'y'), v(b, 20, 'n'), v(b, 200, 'y'), v(d, 5, 'nonsense'), v(me, 9, 'n')], me.pk);
    expect([...t.counts]).toEqual([['y', 1], ['n', 1]]);
    expect(t).toMatchObject({ people: 2, mine: ['y'] });
    expect(tally({ ...poll, multiple: true }, [v(d, 5, 'y', 'n', 'y')], null).counts.get('n')).toBe(1);
    expect(tally(poll, [v(d, 5, 'y', 'n')], null).counts.get('n')).toBeUndefined();
    expect(readPoll(me.sign(1, 'x', p.tags))).toBeNull();
  });
  it('are posted, answered and marked as sensitive', async () => {
    const { r, me, c } = await signedIn();
    const p = await c.actions.post({ content: 'Tea?', warning: ' hot ', poll: { options: ['Yes ', 'No'], multiple: true, endsAt: 4e9 } });
    expect(p.kind).toBe(1068);
    expect(p.tags).toEqual([['content-warning', 'hot'], ['option', 'o1', 'Yes'], ['option', 'o2', 'No'], ['relay', expect.stringContaining('ws://')], ['polltype', 'multiplechoice'], ['endsAt', '4000000000']]);
    await c.actions.vote(p, ['o1']);
    await c.actions.vote(p, ['o2']);
    await until(() => sent(r, 1018).length === 2);
    expect(tally(readPoll(p)!, sent(r, 1018), me.pk).mine).toEqual(['o2']);
    expect((await c.actions.post({ content: 'x', warning: '' })).tags).toEqual([['content-warning']]);
  });
});

describe('lists', () => {
  it('saves notes and articles without losing what other apps wrote', async () => {
    const { r, me, c } = await signedIn((me) => [me.sign(10003, 'secret', [['r', 'https://a.example'], ['title', 'x']], 1000)]);
    const a = someone();
    const note = a.sign(1, 'keep me');
    const article = a.sign(30023, 'long', [['d', 'one:two'], ['title', 'T']]);
    await c.ingest(note);
    await c.ingest(article);
    await c.actions.setListed('save', note, true);
    await c.actions.setListed('save', article, true);
    expect(c.actions.isListed('save', note)).toBe(true);
    const now = () => c.store.replaceable(10003, me.pk)!;
    expect(now().content).toBe('secret');
    expect(now().tags.map((t) => t.slice(0, 2))).toEqual([['r', 'https://a.example'], ['title', 'x'], ['e', note.id], ['a', `30023:${a.pk}:one:two`]]);
    // A later version of the article is still saved.
    expect(c.actions.isListed('save', a.sign(30023, 'longer', [['d', 'one:two']]))).toBe(true);
    await c.actions.setListed('save', note, false);
    await c.actions.forget('save', now().tags.at(-1)!);
    expect(now().tags).toHaveLength(2);
    await c.actions.setListed('pin', note, true);
    await until(() => sent(r, 10001).length === 1);
  });
  it('mutes words, topics and conversations, and undoes it', async () => {
    const { me, c } = await signedIn();
    const { actions } = c;
    const id = 'ab'.repeat(32);
    await actions.setMutedEntry('word', ' Casino ', true);
    await actions.setMutedEntry('word', 'casino', true);
    await actions.setMutedEntry('t', '#Spam', true);
    await actions.setMutedEntry('e', id, true);
    expect(c.store.replaceable(10000, me.pk)!.tags).toEqual([['word', 'casino'], ['t', 'spam'], ['e', id]]);
    expect(actions.mutedEntries().map((e) => e.type)).toEqual(['word', 't', 'e']);
    expect(actions.isHidden(someone().sign(1, 'CASINO'))).toBe(true);
    await actions.setMutedEntry('word', 'CASINO', false);
    await actions.setMutedEntry('t', 'spam', false);
    expect(actions.isHidden(someone().sign(1, 'CASINO', [['t', 'spam']]))).toBe(false);
    expect(actions.isHidden(someone().sign(1, 'x', [['e', id, '', 'root']]))).toBe(true);
  });
  it('makes, changes and deletes lists of people', async () => {
    const { r, me, c } = await signedIn();
    const [a, b] = [someone().pk, someone().pk];
    const e = await c.actions.createSet(' Friends ', [a]);
    const d = e.tags[0]![1]!;
    // Several in the same second keep their order.
    await Promise.all([c.actions.setInSet(d, b, true), c.actions.setInSet(d, a, false), c.actions.renameSet(d, 'Pals')]);
    const now = () => c.store.replaceable(30000, me.pk, d);
    expect(now()!.tags).toEqual([['d', d], ['title', 'Pals'], ['p', b]]);
    // Changed in another app meanwhile.
    r.add(me.sign(30000, 'private', [['d', d], ['title', 'Pals'], ['p', b], ['x', 'keep']], now()!.created_at + 5));
    await c.actions.setInSet(d, a, true);
    expect(now()!.tags).toEqual([['d', d], ['title', 'Pals'], ['p', b], ['x', 'keep'], ['p', a]]);
    expect(now()!.content).toBe('private');
    await c.actions.remove([now()!]);
    expect(now()).toBeUndefined();
    await until(() => sent(r, 5).length === 1);
    expect(sent(r, 5)[0]!.tags).toContainEqual(['a', `30000:${me.pk}:${d}`]);
    await expect(c.actions.setInSet(d, a, true)).rejects.toThrow('gone');
  });
});

describe('reports', () => {
  it('do not go to the inbox of the person they are about', async () => {
    const theirs = await relay();
    rs.push(theirs);
    const { r, c } = await signedIn();
    const bad = someone();
    await c.ingest(bad.sign(10002, '', [['r', theirs.url]]));
    const note = bad.sign(1, 'buy now');
    const e = await c.actions.report({ pubkey: bad.pk, note }, 'spam', ' again ');
    expect(e).toMatchObject({ kind: 1984, content: 'again', tags: [['e', note.id, 'spam'], ['p', bad.pk]] });
    await until(() => sent(r, 1984).length === 1);
    expect(sent(theirs, 1984)).toHaveLength(0);
    expect((await c.actions.report({ pubkey: bad.pk }, 'impersonation')).tags).toEqual([['p', bad.pk, 'impersonation']]);
  });
});

describe('files in private messages', () => {
  it('open again with what the message says, and not otherwise', async () => {
    const { blob, tags } = await encryptFile({ blob: new Blob(['hello file'], { type: 'image/png' }), kind: 'image', name: 'x', width: 4, height: 3 });
    const body = new Uint8Array(await blob.arrayBuffer());
    expect(new TextDecoder().decode(body)).not.toContain('hello');
    const real = globalThis.fetch;
    let serve = body;
    globalThis.fetch = async () => new Response(serve);
    try {
      const f = readFile({ content: 'https://a.example/x', tags })!;
      expect(f).toMatchObject({ kind: 'image', mime: 'image/png', width: 4, height: 3 });
      const open = await openFile(f);
      expect(await open.text()).toBe('hello file');
      expect(open.type).toBe('image/png');
      serve = body.map((x, i) => (i ? x : x ^ 1));
      await expect(openFile(f)).rejects.toThrow('changed');
    } finally {
      globalThis.fetch = real;
    }
    const as = (mime: string) => readFile({ content: 'https://a.example/x', tags: tags.map((t) => (t[0] === 'file-type' ? ['file-type', mime] : t)) })!;
    // Neither may run as part of the app.
    expect(as('image/svg+xml').kind).toBe('file');
    expect(as('text/html').kind).toBe('file');
    expect(sentWhat({ content: '', tags })).toBe('Sent a picture');
    expect(readFile({ content: 'https://a.example/x', tags: [] })).toBeNull();
    expect(readFile({ content: 'javascript:1', tags })).toBeNull();
  });
});
