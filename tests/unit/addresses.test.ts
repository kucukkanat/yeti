import { afterEach, describe, expect, it } from 'vitest';
import { rankPeople, scoreAddress } from '@/features/discover/search';
import { Addresses } from '@/nostr/addresses';
import { Database } from '@/nostr/db';
import type { Lookup } from '@/lib/nip05';
import { sleep, someone, until } from './helpers';

const db = new Database(`addresses-${process.pid}`);
let made: Addresses[] = [];
const make = (answer: (a: string) => Lookup, log: string[] = []) => {
  const a = new Addresses(db, async (x) => (log.push(x), answer(x)));
  made.push(a);
  return a;
};
afterEach(async () => {
  made.forEach((a) => a.stop());
  made = [];
  await db.del('addresses');
});

describe('claimed addresses', () => {
  const pk = 'ab'.repeat(32);
  const found: Lookup = { state: 'found', pubkey: pk, relays: [] };
  it('believes only what the website says, and asks once for everyone who claims it', async () => {
    const log: string[] = [];
    const a = make(() => found, log);
    expect(a.verdict(pk, 'Mara.example')).toBeUndefined();
    a.check('Mara.example');
    a.check('mara.example');
    await until(() => a.verdict(pk, 'mara.example') !== undefined);
    expect(a.verdict(pk, 'mara.example')).toBe(true);
    expect(a.verdict('cd'.repeat(32), 'mara.example')).toBe(false);
    a.check('mara.example');
    await sleep(20);
    expect(log).toEqual(['_@mara.example']);
  });
  it('does not confirm what cannot be asked, and never knocks at home', async () => {
    const log: string[] = [];
    const a = make(() => ({ state: 'unreachable' }), log);
    a.check('x@quiet.example');
    await until(() => a.verdict(pk, 'x@quiet.example') === null);
    for (const x of ['x@192.168.1.1', 'x@localhost', 'x@router.local', 'x@a.example:8080', '@@@v', 'x@a.example/path']) {
      a.check(x);
      expect(a.verdict(pk, x)).toBe(false);
    }
    await sleep(20);
    expect(log).toHaveLength(1);
  });
  it('remembers answers', async () => {
    const a = make(() => found);
    a.check('mara.example');
    await until(async () => (await db.get('addresses')) !== undefined);
    const log: string[] = [];
    const b = make(() => found, log);
    b.check('mara.example');
    await until(() => b.verdict(pk, 'mara.example'));
    expect(log).toEqual([]);
  });
});

describe('people with the same name', () => {
  const nobody = { follows: new Set<string>(), friends: new Map<string, number>() };
  const named = (extra: object = {}) => {
    const p = someone();
    return { pk: p.pk, profile: p.sign(0, JSON.stringify({ name: 'fiatjaf', ...extra })) };
  };
  it('puts whoever can prove it first', () => {
    const copies = Array.from({ length: 12 }, () => named());
    const real = named({ nip05: '_@fiatjaf.com' });
    const liar = named({ nip05: 'fiatjaf@fiatjaf.com' });
    const all = [...copies, liar, real].map((x) => x.profile);
    const remote = new Map(copies.map((x, i) => [x.pk, i]));
    // Unchecked claims come into view, where they are checked.
    expect(rankPeople(all, 'fiatjaf', { ...nobody, remote }).slice(0, 2).sort()).toEqual([real.pk, liar.pk].sort());
    const out = rankPeople(all, 'fiatjaf', { ...nobody, remote, verdict: (p) => p === real.pk });
    expect(out[0]).toBe(real.pk);
    expect(out.indexOf(liar.pk)).toBeGreaterThan(5);
  });
  it('trusts people you know more than any address', () => {
    const real = named({ nip05: '_@fiatjaf.com' });
    const mine = named();
    expect(rankPeople([real.profile, mine.profile], 'fiatjaf', { ...nobody, follows: new Set([mine.pk]), verdict: () => true })[0]).toBe(mine.pk);
    expect(rankPeople([real.profile, mine.profile], 'fiatjaf', { ...nobody, friends: new Map([[mine.pk, 8]]), verdict: () => true })[0]).toBe(mine.pk);
  });
  it('weighs a name of its own more than one at a big provider', () => {
    expect(scoreAddress('fiatjaf.com', 'fiatjaf', true)).toBeGreaterThan(scoreAddress('fiatjaf@provider.example', 'fiatjaf', true));
    expect(scoreAddress('fiatjaf@provider.example', 'fiatjaf', false)).toBe(0);
    // Not being able to ask is not a no.
    expect(scoreAddress('fiatjaf.com', 'fiatjaf', null)).toBe(scoreAddress('fiatjaf.com', 'fiatjaf', undefined));
  });
});
