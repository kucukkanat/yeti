import { describe, expect, it } from 'vitest';
import { buildActivity, followedSince, meaning, unreadCount } from './activity';
import { fanPoints } from './fan-points';
import { keepPlace, RowLayout } from './layout';
import { encodeMentions, findPeople, insertMention, markMentions, mentionAt } from './mentions';
import { imetaTag } from './pictures';
import type { NostrEvent } from '@/nostr/types';
import { parseProfile } from '@/nostr/profile';
import { npub } from '@/nostr/entities';

let n = 0;
const id = (x: string | number) => String(x).padStart(64, '0');
const [me, ann, bob] = [id('a1'), id('b2'), id('c3')];
const ev = (pubkey: string, kind: number, content = '', tags: string[][] = [], created_at = ++n): NostrEvent => ({ id: id(`e${created_at}`), pubkey, kind, content, tags, created_at, sig: '' });

describe('row layout', () => {
  it('places rows by measured height and guesses the rest', () => {
    const l = new RowLayout(100);
    l.setRows(['a', 'b', 'c', 'd']);
    expect(l.total).toBe(400);
    expect(l.measure('b', 40)).toBe(true);
    expect(l.measure('b', 40.2)).toBe(false);
    l.compute();
    expect(l.top('c')).toBe(140);
    expect(l.range(90, 145)).toEqual([0, 3]);
    expect(l.at(-50)).toBe(0);
    expect(l.at(99999)).toBe(3);
  });
  it('remembers heights when rows are inserted above', () => {
    const l = new RowLayout(100);
    l.setRows(['a', 'b']);
    l.measure('a', 70);
    l.setRows(['x', 'a', 'b']);
    expect(l.top('b')).toBe(170);
    expect(l.top('gone')).toBeUndefined();
  });
  it('copes with an empty list', () => {
    const l = new RowLayout();
    l.setRows([]);
    expect(l.range(0, 800)).toEqual([0, 0]);
    expect(l.total).toBe(0);
  });
  it('keeps the reader on their note, or the next one left', () => {
    expect(keepPlace(['a', 'b', 'c'], ['x', 'a', 'b', 'c'], 'b')).toBe('b');
    expect(keepPlace(['a', 'b', 'c'], ['a', 'c'], 'b')).toBe('c');
    expect(keepPlace(['a', 'b'], ['a'], 'b')).toBe('a');
    expect(keepPlace(['a'], [], 'a')).toBeUndefined();
  });
});

describe('mentions', () => {
  it('finds the unfinished name before the caret', () => {
    expect(mentionAt('hi @ju', 6)).toEqual({ start: 3, query: 'ju' });
    expect(mentionAt('hi @june pa', 11)).toEqual({ start: 3, query: 'june pa' });
    expect(mentionAt('mail me@home', 12)).toBeNull();
    expect(mentionAt('@a b c d', 8)).toBeNull();
  });
  const person = (pk: string, name: string) => parseProfile(pk, ev(pk, 0, JSON.stringify({ display_name: name })));
  const people = [person(ann, 'Zoë Ann'), person(bob, 'Ann Bee'), parseProfile(me, undefined)];
  it('matches the start of any word, without accents, best first', () => {
    expect(findPeople(people, 'ann').map((p) => p.pubkey)).toEqual([bob, ann]);
    expect(findPeople(people, 'zoe').map((p) => p.pubkey)).toEqual([ann]);
    expect(findPeople(people, '')).toHaveLength(2);
    expect(findPeople(people, 'npub')).toHaveLength(0);
  });
  it('inserts and encodes, longest name first', () => {
    const r = insertMention('hey @an there', { start: 4, query: 'an' }, 'Ann Bee');
    expect(r).toEqual({ text: 'hey @Ann Bee there', caret: 13 });
    const named = { Ann: 'x', 'Ann Bee': 'y' };
    expect(encodeMentions('@Ann Bee, @Ann and @Annika a@Ann', named, (p) => p)).toBe('nostr:y, nostr:x and @Annika a@Ann');
    expect(markMentions('hey @Ann Bee!', named)).toEqual([{ text: 'hey ', mark: false }, { text: '@Ann Bee', mark: true }, { text: '!', mark: false }]);
  });
  it('completes pasted ids', () => {
    const who = npub(ann);
    expect(encodeMentions(`see ${who} and nostr:${who}`, {}, (p) => p)).toBe(`see nostr:${who} and nostr:${who}`);
  });
});

describe('activity', () => {
  const mine = ev(me, 1, 'mine');
  const other = ev(ann, 1, 'hers');
  const get = (x: string) => [mine, other].find((e) => e.id === x);
  const ctx = { me, get, muted: (p: string) => p === id('dd') };
  it('tells replies, quotes, mentions and side talk apart', () => {
    expect(meaning(ev(bob, 1, 'yes', [['e', mine.id, '', 'root'], ['p', me]]), ctx)).toBe('reply');
    expect(meaning(ev(bob, 1, 'look', [['q', mine.id], ['p', me]]), ctx)).toBe('quote');
    expect(meaning(ev(bob, 1, `hi nostr:${npub(me)}`, [['e', other.id, '', 'root'], ['p', me]]), ctx)).toBe('mention');
    expect(meaning(ev(bob, 1, 'hm', [['e', other.id, '', 'root'], ['p', me]]), ctx)).toBe('also');
    // The parent is unknown but its author is in the tag.
    expect(meaning(ev(bob, 1, 'yes', [['e', id('77'), '', 'root', me], ['p', me]]), ctx)).toBe('reply');
  });
  it('gathers likes, drops mine, muted people, downvotes and likes of other notes', () => {
    const like = (by: string, to: NostrEvent, content = '+') => ev(by, 7, content, [['e', to.id], ['p', to.pubkey]]);
    const list = buildActivity([like(ann, mine), like(bob, mine), like(bob, mine), like(me, mine), like(id('dd'), mine), like(id('ee'), mine, '-'), like(bob, other)], {}, ctx);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ what: 'like', people: [bob, ann], words: mine, onReply: false });
  });
  it('sorts everything by time and counts what is new', () => {
    const r = ev(ann, 1, 'yes', [['e', mine.id, '', 'root'], ['p', me]]);
    const list = buildActivity([r], { [bob]: r.created_at + 5 }, ctx);
    expect(list.map((e) => e.what)).toEqual(['follow', 'reply']);
    expect(unreadCount(list, r.created_at)).toBe(1);
  });
  it('only trusts a follow at the end of a list', () => {
    const p = (x: string | number) => ['p', id(x)];
    expect(followedSince(ev(ann, 3, '', [p(1), p(2), ['p', me]], 50), me)).toBe(50);
    expect(followedSince(ev(ann, 3, '', [['p', me], p(1), p(2), p(3), p(4)], 50), me)).toBeUndefined();
  });
});

describe('pictures and fan', () => {
  it('writes imeta without line breaks in the description', () => {
    const tag = imetaTag('https://x.example/a.jpg', 'ff', { blob: new Blob([], { type: 'image/jpeg' }), width: 2, height: 1, blurhash: 'L', alt: ' a\nb ' });
    expect(tag).toEqual(['imeta', 'url https://x.example/a.jpg', 'm image/jpeg', 'dim 2x1', 'x ff', 'blurhash L', 'alt a b']);
  });
  it('keeps every button on screen and apart', () => {
    for (const [x, y] of [[5, 5], [385, 840], [195, 400], [5, 840], [385, 5]] as const) {
      const pts = fanPoints(x, y, 4, 390, 844);
      for (const [a, b] of pts) expect(a >= 29 && a <= 361 && b >= 29 && b <= 815).toBe(true);
      pts.forEach((p, i) => pts.slice(i + 1).forEach((q) => expect(Math.hypot(p[0] - q[0], p[1] - q[1])).toBeGreaterThan(52)));
    }
  });
});
