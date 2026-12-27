import { describe, expect, it } from 'vitest';
import { night, Sitting } from '../../src/features/feed/late.ts';
import { Postman } from '../../src/features/messages/postman.ts';
import type { Conversation } from '../../src/features/messages/model.ts';
import { add } from '../../src/features/account/earned.ts';
import { casting, dye, GROWN, little, outfit, rgb, season, tinted } from '../../src/ui/look.ts';
import type { Clip } from '../../src/ui/mascot-clips.ts';

const day = (m: number) => new Date(2026, m - 1, 15);
const all = () => true;

describe('what he wears', () => {
  it('follows the seasons, on both halves of the world', () => {
    expect([1, 3, 5, 6, 8, 9, 11, 12].map((m) => season(day(m), 'Europe/Amsterdam'))).toEqual([undefined, 'spring', 'spring', 'summer', 'summer', 'autumn', 'autumn', undefined]);
    expect([1, 4, 7, 10].map((m) => season(day(m), 'Australia/Sydney'))).toEqual(['summer', 'autumn', undefined, 'spring']);
  });
  it('keeps to what was chosen', () => {
    expect(outfit('beanie', day(7), '')).toBe('beanie');
    expect(outfit('scarf', day(7), '')).toBeUndefined();
    expect(outfit('gold', day(7), '')).toBeUndefined();
    expect(outfit('auto', day(7), '')).toBe('summer');
  });
  it('dresses him only where he can stay dressed', () => {
    const as = casting('idle', { outfit: 'summer' }, all);
    expect([as('idle'), as('read'), as('startled'), as('celebrate')]).toEqual(['idle_summer', 'read_summer', 'thumbsup_summer', 'thumbsup_summer']);
    expect(casting('puzzled', { outfit: 'summer' }, all)('idle')).toBe('idle');
    const few = (c: Clip) => ['idle_summer', 'thumbsup_summer'].includes(c);
    expect(casting('idle', { outfit: 'summer' }, few)('idle')).toBe('idle_summer');
    // No clothes for reading yet: then the whole refresh is without.
    expect(casting('book', { outfit: 'summer' }, few)('idle')).toBe('idle');
  });
  it('sends the little one, except for work', () => {
    const as = casting('puzzled', { little: true }, all);
    expect([as('puzzled'), as('idle')]).toEqual(['babyup', 'babyidle']);
    expect(casting('chest', { little: true }, all)('chest')).toBe('chest');
    expect(casting('idle', { little: true }, () => false)('idle')).toBe('idle');
  });
  it('grows up in three weeks, and only if born here', () => {
    expect(little({ createdAt: 0 }, 5)).toBeUndefined();
    expect(little({ made: true, createdAt: 0 }, 0)).toBeCloseTo(1);
    expect(little({ made: true, createdAt: 0 }, GROWN / 2)).toBeCloseTo(1.2);
    expect(little({ made: true, createdAt: 0 }, GROWN)).toBeUndefined();
  });
});

describe('the dye', () => {
  const one = (...px: number[]) => {
    const a = new Uint8ClampedArray([...px, 255]);
    dye(a, rgb('#3B57D9'));
    return [...a].slice(0, 3);
  };
  it('turns the scarf, and nothing else', () => {
    const [r, , b] = one(196, 72, 40);
    expect(b! > r! * 2).toBe(true);
    // Fur, skin, tongue, gold and a blue book.
    for (const px of [[240, 230, 228], [96, 116, 150], [229, 138, 143], [240, 174, 44], [59, 87, 217]] as const) expect(one(...px)).toEqual([...px]);
  });
  it('leaves other red things alone', () => expect((['idle', 'chest', 'carpet', 'topple'] as const).map(tinted)).toEqual([true, false, false, false]));
});

it('keeps what was earned', () => expect(add({ beanie: true }, { beanie: false, helmet: true, gold: false })).toEqual({ beanie: true, helmet: true, gold: false }));

describe('late at night', () => {
  it('counts the hours after midnight to the evening before', () => {
    expect(night(new Date(2026, 4, 3, 23, 30))).toBe('2026-5-3');
    expect(night(new Date(2026, 4, 4, 2, 0))).toBe('2026-5-3');
    expect(night(new Date(2026, 4, 4, 9, 0))).toBeUndefined();
  });
  it('speaks up after twenty minutes without a pause, once', () => {
    const start = new Date(2026, 4, 3, 23, 10).getTime();
    const s = new Sitting(undefined);
    const at = (min: number) => s.seen(start + min * 60000);
    for (let m = 0; m < 20; m += 2) expect(at(m)).toBeUndefined();
    expect(at(20)).toBe('2026-5-3');
    s.tell('2026-5-3');
    expect(at(21)).toBeUndefined();
    // A pause starts the count again.
    const t = new Sitting(undefined);
    t.seen(start);
    expect(t.seen(start + 25 * 60000)).toBeUndefined();
  });
});

describe('the postman', () => {
  const chat = (key: string, at: number, from = key): Conversation => ({ key, people: [key], messages: [{ id: key + at, from, at, ts: at, kind: 14, content: '', tags: [] }] });
  const T = 1_800_000_000;
  it('brings what is new, not too often', () => {
    const p = new Postman('me', T * 1000);
    const now = (s: number) => (T + s) * 1000;
    expect(p.next([chat('a', T - 50)], 0, now(1))).toBeUndefined();
    expect(p.next([chat('a', T + 5, 'me')], 0, now(5))).toBeUndefined();
    expect(p.next([chat('a', T + 9)], 0, now(9))?.key).toBe('a');
    expect(p.next([chat('a', T + 9)], 0, now(40))).toBeUndefined();
    // The same person again soon, and somebody else right after another delivery.
    expect(p.next([chat('a', T + 60)], 0, now(60))).toBeUndefined();
    expect(p.next([chat('b', T + 70)], 0, now(70))?.key).toBe('b');
    expect(p.next([chat('c', T + 75)], 0, now(75))).toBeUndefined();
  });
});
