import { describe, expect, it } from 'vitest';
import { loadPacks, rankPacks, vetPacks } from '@/nostr/packs';
import { makeClient, relay, someone, type Person } from './helpers';

const now = Math.floor(Date.now() / 1000);
const people = (n: number) => Array.from({ length: n }, () => ['p', someone().pk]);
const pack = (title: string, { by = someone(), n = 12, about = 'Good people', image = true, days = 5, who = people(n) }: { by?: Person; n?: number; about?: string; image?: boolean; days?: number; who?: string[][] } = {}) =>
  by.sign(39089, '', [['d', title], ['title', title], ...(about ? [['description', about]] : []), ...(image ? [['image', 'https://x.example/a.jpg']] : []), ...who], now - days * 86400);
const titles = (events: Parameters<typeof rankPacks>[0], o: Parameters<typeof rankPacks>[1] = {}) => rankPacks(events, { languages: ['en-GB'], ...o }).map((p) => p.title);

describe('ranking packs', () => {
  it('shows one decent pack per author, newest first', () => {
    const [a, b, c] = [someone(), someone(), someone()];
    const out = rankPacks([
      a.sign(39089, '', [['d', '1'], ['title', 'Old one'], ...people(5)], 100),
      a.sign(39089, '', [['d', '2'], ['title', 'New one'], ...people(5)], 200),
      b.sign(39089, '', [['d', '1'], ['title', 'Lonely'], ...people(1)]),
      b.sign(39089, '', [['d', '2'], ...people(5)]),
      c.sign(39089, '', [['d', '1'], ['title', 'Described'], ['description', 'Hello'], ...people(4), ['p', 'junk']], 50),
    ]);
    expect(out.map((p) => p.title)).toEqual(['Described', 'New one']);
    expect(out[0]!.people).toHaveLength(4);
    expect(rankPacks([a.sign(39089, '', [['title', 'Muted'], ...people(5)])], { isMuted: (p) => p === a.pk })).toEqual([]);
  });
  it('never shows adult lists, block lists, bots and leftovers of tests', () => {
    expect(titles(['NSFW', 'SCAMMERS & SPAMMERS', 'Content Bots', 'Preview Pack mup1uk1n1m1n', 'IR Mine Pack 1790833521629', 'Test1', 'Follow Pack mup39hu9dwmp'].map((t) => pack(t)))).toEqual([]);
  });
  it('puts subjects anyone can enjoy first, and only one pack for each', () => {
    const out = titles([pack('Bitcoiners', { days: 0 }), pack('Bitcoin friends'), pack('Photography'), pack('Photographers of note', { days: 200 }), pack('Relay developers'), pack('News', { n: 105 })]);
    expect(out[0]).toBe('Photography');
    expect(out).not.toContain('Photographers of note');
    expect(out.filter((t) => t.startsWith('Bitcoin'))).toHaveLength(1);
  });
  it('leaves other languages for people who read them', () => {
    const list = [pack('Notícias'), pack('Новости'), pack('Hiking')];
    expect(titles(list)[0]).toBe('Hiking');
    expect(titles(list, { languages: ['pt-br'] })[0]).toBe('Notícias');
    const five = ['Hiking', 'Music', 'Books', 'Chess', 'Cooking'].map((t) => pack(t));
    expect(titles([...list.slice(0, 2), ...five])).toHaveLength(5);
  });
  it('does not repeat the same people under another name', () => {
    const who = people(12);
    expect(titles([pack('Hiking', { who }), pack('Chess', { who: who.slice(0, 10) })])).toHaveLength(1);
  });
});

describe('vetting packs', () => {
  it('drops packs of silent or nameless accounts and puts people with a face first', async () => {
    const r = await relay();
    const c = makeClient([r.url]);
    const [face, plain, third, ghost] = [someone(), someone(), someone(), someone()];
    r.add(face.sign(0, JSON.stringify({ name: 'Face', picture: 'https://x.example/f.jpg' })));
    r.add(plain.sign(0, JSON.stringify({ name: 'Plain' })));
    r.add(third.sign(0, JSON.stringify({ name: 'Third' })));
    for (const p of [face, plain, third]) r.add(p.sign(1, 'hello', [], now - 3600));
    const tag = (l: Person[]) => l.map((p) => ['p', p.pk]);
    r.add(pack('Alive', { who: tag([plain, third, face]) }));
    r.add(pack('Ghosts', { who: tag([ghost, someone(), someone()]) }));
    await loadPacks(c);
    const ranked = rankPacks(c.store.query({ kinds: [39089] }));
    expect(ranked).toHaveLength(2);
    const vetted = await vetPacks(c, ranked);
    expect(vetted.map((p) => p.title)).toEqual(['Alive']);
    expect(vetted[0]!.people[0]).toBe(face.pk);
    // Their notes are here already when the feed asks for them.
    expect(c.store.query({ kinds: [1] })).toHaveLength(3);
    await c.destroy();
    await r.stop();
  });
});
