import { describe, expect, it } from 'vitest';
import { nip19 } from 'nostr-tools';
import type { NostrEvent } from '@/nostr';
import { askRelays, fold, lookUpAddress, pickNotes, rankPeople, readQuery, scorePerson, worthReading } from '@/features/discover/search';
import { choosePacks, countFriends, matchTopics, suggestPeople, suggestTopics } from '@/features/discover/suggest';
import { makeClient, relay, someone, type Person } from './helpers';

const now = Math.floor(Date.now() / 1000);
const person = (name: string, extra: object = {}): Person & { profile: NostrEvent } => {
  const p = someone();
  return { ...p, profile: p.sign(0, JSON.stringify({ name, ...extra })) };
};
const nobody = () => false;
const nobodyKnown = { follows: new Set<string>(), friends: new Map<string, number>() };

describe('reading a search', () => {
  const pk = 'ab'.repeat(32);
  it('knows what was typed or pasted', () => {
    expect(readQuery('  ')).toEqual({ type: 'empty' });
    expect(readQuery(nip19.npubEncode(pk))).toMatchObject({ type: 'entity', entity: { type: 'profile', pubkey: pk } });
    expect(readQuery(`nostr:${nip19.nprofileEncode({ pubkey: pk, relays: ['wss://r.example'] })}`)).toMatchObject({ entity: { relays: ['wss://r.example'] } });
    expect(readQuery(`https://njump.me/${nip19.noteEncode(pk)}?x=1`)).toMatchObject({ entity: { type: 'event', id: pk } });
    expect(readQuery('#Bread')).toEqual({ type: 'topic', tag: 'bread' });
    expect(readQuery('Mara@Fjordmail.example')).toEqual({ type: 'address', address: 'mara@fjordmail.example', text: 'Mara' });
    expect(readQuery('fjordmail.example')).toMatchObject({ address: '_@fjordmail.example' });
    expect(readQuery('@mara')).toEqual({ type: 'text', text: 'mara' });
    expect(readQuery('slow cyclist')).toEqual({ type: 'text', text: 'slow cyclist' });
  });
  it('never treats a pasted private key as something to send out', () => {
    // Stays plain text here; useSearch must not ask relays about it.
    expect(readQuery(nip19.nsecEncode(new Uint8Array(32).fill(7)))).toEqual({ type: 'secret' });
  });
});

describe('ranking', () => {
  const mara = person('mara', { display_name: 'Mára Lindqvist', about: 'Grows vegetables', nip05: 'mara@fjordmail.example' });
  const tamara = person('Tamara');
  const fan = person('Bob', { about: 'I like Mara' });
  it('puts names before the rest and ignores accents', () => {
    expect(fold('Mára')).toBe('mara');
    expect(rankPeople([fan.profile, tamara.profile, mara.profile], 'mara', nobodyKnown)).toEqual([mara.pk, tamara.pk, fan.pk]);
    expect(scorePerson(mara.profile, 'lind')).toBeGreaterThan(0);
    expect(scorePerson(mara.profile, 'mara vegetables')).toBeGreaterThan(0);
    expect(scorePerson(mara.profile, 'mara radio')).toBe(0);
  });
  it('prefers people you know over namesakes', () => {
    const other = person('mara');
    // A relay that knows who is trusted finds the real one among copies, but not before someone you follow.
    const trusted = new Map([[other.pk, 0]]);
    expect(rankPeople([other.profile, mara.profile], 'mara', { ...nobodyKnown, trusted, remote: new Map([[mara.pk, 0]]) })[0]).toBe(other.pk);
    expect(rankPeople([other.profile, mara.profile], 'mara', { follows: new Set([mara.pk]), friends: new Map(), trusted })[0]).toBe(mara.pk);
    expect(rankPeople([other.profile, mara.profile], 'mara', { follows: new Set([other.pk]), friends: new Map() })[0]).toBe(other.pk);
    expect(rankPeople([other.profile, mara.profile], 'mara', { follows: new Set(), friends: new Map([[mara.pk, 5]]) })[0]).toBe(mara.pk);
  });
  it('drops spam, muted people and floods from notes', () => {
    const [a, b, c] = [someone(), someone(), someone()];
    const notes = [
      ...Array.from({ length: 6 }, (_, i) => a.sign(1, `bread ${i}`, [], now - i)),
      b.sign(1, 'bread', Array.from({ length: 12 }, (_, i) => ['t', `t${i}`])),
      c.sign(1, 'Bread is muted'),
      someone().sign(1, 'cake'),
    ];
    const out = pickNotes(notes, 'BREAD', (e) => e.pubkey === c.pk);
    expect(out.map((e) => e.content)).toEqual(['bread 0', 'bread 1', 'bread 2']);
    expect(worthReading(a.sign(1, 'hi', [['e', 'ab'.repeat(32), '', 'root']]))).toBe(false);
  });
});

describe('asking relays', () => {
  it('collects verified results and says who answered', async () => {
    const r = await relay();
    const c = makeClient([r.url]);
    const mara = person('mara');
    const liar = { ...person('mara').profile, sig: 'a'.repeat(128) };
    r.add(mara.profile);
    r.add(liar);
    r.add(mara.sign(1, 'mara was here'));
    const got: string[] = [];
    const { done } = askRelays(c, [r.url, 'ws://localhost:1'], 'mara', (e) => got.push(`${e.kind}:${e.pubkey}`));
    expect((await done).answered).toBe(1);
    expect(got.sort()).toEqual([`0:${mara.pk}`, `1:${mara.pk}`]);
    const down = askRelays(c, ['ws://localhost:1'], 'mara', () => undefined);
    expect((await down.done).answered).toBe(0);
    await c.destroy();
    await r.stop();
  });
  it('looks up addresses without trusting the answer', async () => {
    const pk = 'cd'.repeat(32);
    const says = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
    expect(await lookUpAddress('mara@x.example', says({ names: { Mara: pk }, relays: { [pk]: ['wss://r', 5] } }))).toEqual({ state: 'found', pubkey: pk, relays: ['wss://r'] });
    for (const bad of [{}, null, { names: { mara: 'npub1x' } }, { names: { __proto__: pk } }]) expect((await lookUpAddress('mara@x.example', says(bad))).state).toBe('missing');
    expect((await lookUpAddress('mara@x.example', says({}, 500))).state).toBe('unreachable');
    expect((await lookUpAddress('mara@x.example', (async () => { throw new TypeError('CORS'); }) as unknown as typeof fetch)).state).toBe('unreachable');
  });
});

describe('suggestions', () => {
  const ids = Array.from({ length: 12 }, (_, i) => i.toString(16).repeat(64));
  const pack = (by: Person, title: string, people: string[], d = title) => by.sign(39089, '', [['d', d], ['title', title], ...people.map((p) => ['p', p])]);
  it('leaves out packs that look wrong and caps each author', () => {
    const [a, b, friend] = [someone(), someone(), someone()];
    const out = choosePacks(
      [pack(a, 'One', ids.slice(0, 4)), pack(a, 'Two', ids.slice(0, 4)), pack(a, 'Three', ids.slice(0, 4)), pack(b, 'Tiny', ids.slice(0, 2)), pack(b, 'x', ids), pack(friend, 'From a friend', ids.slice(4, 9)), pack(b, 'All known', ids.slice(9, 12))],
      { follows: new Set([friend.pk, ...ids.slice(9, 12)]), isMuted: nobody },
    );
    expect(out).toHaveLength(4);
    expect(out[0]!.title).toBe('From a friend');
    expect(out.at(-1)!.title).toBe('All known');
  });
  it('suggests people your people follow, then people from packs', () => {
    const lists = [0, 1, 2].map((i) => someone().sign(3, '', ids.slice(0, i + 1).map((p) => ['p', p])));
    const friends = countFriends(lists);
    expect(friends.get(ids[0]!)).toBe(3);
    const packs = choosePacks([pack(someone(), 'Pack', ids.slice(5, 9))], { follows: new Set(), isMuted: nobody });
    expect(suggestPeople(friends, packs, (p) => p === ids[0], 3)).toEqual([{ pubkey: ids[1], friends: 2 }, { pubkey: ids[5], friends: 0 }, { pubkey: ids[6], friends: 0 }]);
  });
  it('finds topics around you and falls back to common ones', () => {
    const [a, b] = [someone(), someone()];
    const notes = [a.sign(1, '', [['t', 'Radio']]), b.sign(1, '', [['t', 'radio']]), a.sign(1, '', [['t', 'old']], now - 999999)];
    const ideas = suggestTopics(notes, now - 1000);
    expect(ideas[0]).toEqual({ tag: 'radio', people: [a.pk, b.pk] });
    expect(ideas).toHaveLength(6);
    expect(matchTopics('rad', ideas).map((t) => t.tag)).toEqual(['radio', 'rad']);
    expect(matchTopics('film photo', ideas).map((t) => t.tag)).toEqual(['filmphoto']);
    expect(matchTopics('2024', ideas)).toEqual([]);
  });
});
