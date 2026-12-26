import { describe, expect, it } from 'vitest';
import { Database } from '@/nostr/db';
import { makeClient, relay, someone, until } from './helpers';

const now = Math.floor(Date.now() / 1000);

describe('Database', () => {
  it('reads the newest first, however far apart they are', async () => {
    const db = new Database(`db-${process.pid}-a`);
    const [a, b] = [someone(), someone()];
    const ages = [10, 4000, 50000, 3 * 86400, 40 * 86400, 900 * 86400];
    for (const [i, age] of ages.entries()) db.save((i % 2 ? b : a).sign(1, `n${i}`, [], now - age), false);
    await db.flush();
    const texts = async (f: Parameters<typeof db.load>[0]) => (await db.load(f)).map((e) => e.content);
    expect(await texts({ kinds: [1], limit: 4 })).toEqual(['n0', 'n1', 'n2', 'n3']);
    expect(await texts({ kinds: [1] })).toHaveLength(6);
    expect(await texts({ kinds: [1], until: now - 4000, since: now - 4 * 86400 })).toEqual(['n1', 'n2', 'n3']);
    expect(await texts({ kinds: [1], authors: [b.pk], limit: 2 })).toEqual(['n1', 'n3']);
    await db.close();
  });
  it('keeps only so many big lists, and always my own', async () => {
    const db = new Database(`db-${process.pid}-b`);
    const me = someone();
    const mine = me.sign(3, '', [], now - 99999);
    db.save(mine, true);
    const others = Array.from({ length: 130 }, (_, i) => someone().sign(3, '', [], now - i));
    for (const e of others) db.save(e, false);
    await db.flush();
    await db.prune();
    const left = await db.load({ kinds: [3], limit: 999 });
    expect(left.length).toBeLessThanOrEqual(101);
    expect(left.some((e) => e.id === mine.id)).toBe(true);
    expect(left.some((e) => e.id === others[0]!.id)).toBe(true);
    expect(left.some((e) => e.id === others[129]!.id)).toBe(false);
    await db.close();
  });
});

describe('a long session', () => {
  it('frees memory without emptying the list on screen, and finds the rest on disk again', async () => {
    const r = await relay();
    const c = makeClient([r.url]);
    const [a, b] = [someone(), someone()];
    for (let i = 0; i < 20; i++) r.add(a.sign(1, `a${i}`, [], now - i));
    const old = Array.from({ length: 30 }, (_, i) => b.sign(1, `b${i}`, [], now - i));
    old.forEach((e) => r.add(e));
    const t = c.timeline('x', { filter: { kinds: [1], authors: [a.pk] } });
    const off = t.retain();
    await until(() => t.state.get().items.length === 20);
    await c.fetch([{ kinds: [1], authors: [b.pk] }]);
    expect(c.store.size).toBeGreaterThanOrEqual(50);
    await c.tidy(20);
    expect(c.store.size).toBe(20);
    expect(t.state.get().items).toHaveLength(20);
    await r.stop();
    c.needEvent(old[3]!.id);
    await until(() => c.store.has(old[3]!.id));
    off();
    await c.destroy();
  });
});
