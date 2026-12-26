import { describe, expect, it } from 'vitest';
import { EventStore } from '@/nostr/event-store';
import { normalizeRelayUrl } from '@/nostr/relay-url';
import { planReads, Router } from '@/nostr/routing';
import { someone } from './helpers';

describe('relay addresses', () => {
  it('canonicalises and refuses unsafe hosts', () => {
    expect(normalizeRelayUrl('Relay.Example.com/')).toBe('wss://relay.example.com');
    expect(normalizeRelayUrl('wss://relay.example.com:443/a/')).toBe('wss://relay.example.com/a');
    for (const bad of ['ws://relay.example.com', 'wss://localhost', 'wss://192.168.1.4', 'wss://10.0.0.1', 'wss://100.83.100.3:4848', 'wss://x.onion', 'wss://[::1]', 'wss://u:p@a.com', 'https://a.com', 'wss://intranet', ''])
      expect(normalizeRelayUrl(bad), bad).toBeNull();
    expect(normalizeRelayUrl('ws://localhost:7777', true)).toBe('ws://localhost:7777');
    expect(normalizeRelayUrl('ws://192.168.0.2', true)).toBeNull();
  });
});

describe('planReads', () => {
  const lists: Record<string, string[]> = { a: ['r1', 'r2'], b: ['r1', 'r3'], c: ['r1'], d: ['r4'] };
  it('covers everyone from few relays', () => {
    const plan = planReads(['a', 'b', 'c', 'd', 'e'], (p) => lists[p] ?? null, ['def'], { perAuthor: 1 });
    expect(plan.get('r1')?.sort()).toEqual(['a', 'b', 'c']);
    expect(plan.get('r4')).toEqual(['d']);
    expect(plan.get('def')).toEqual(['e']);
    expect(plan.size).toBe(3);
  });
  it('gives each author a second relay when there is one', () => {
    const plan = planReads(['a'], (p) => lists[p] ?? null, ['def']);
    expect([...plan.keys()].sort()).toEqual(['r1', 'r2']);
  });
  it('avoids failing relays and falls back when the budget runs out', () => {
    const plan = planReads(['a'], (p) => lists[p] ?? null, ['def'], { perAuthor: 1, health: (u) => (u === 'r1' ? -5 : 0) });
    expect([...plan.keys()]).toEqual(['r2']);
    const tight = planReads(['a', 'd'], (p) => lists[p] ?? null, ['def'], { perAuthor: 1, maxRelays: 1 });
    expect([...tight.values()].flat().sort()).toEqual(['a', 'd']);
  });
  it('also asks the best fallbacks about people whose own relays may be closed', () => {
    const plan = planReads(['a', 'd', 'x'], (p) => ({ ...lists, x: ['def1', 'r9'] })[p] ?? null, ['def1', 'def2', 'def3'], { net: true, health: (u) => (u === 'def3' ? -1 : u === 'def2' ? 1 : 0) });
    expect(plan.get('def2')?.sort()).toEqual(['a', 'd']);
    expect(plan.get('def1')?.sort()).toEqual(['a', 'd', 'x']);
    expect(plan.has('def3')).toBe(false);
  });
});

describe('planning with few connections', () => {
  const list = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`p${i}`, [`own${i}`, i % 2 ? 'big' : 'large']]));
  it('stops when another relay would add little', () => {
    const lists = list(40);
    const plan = planReads(Object.keys(lists), (p) => lists[p]!, ['def'], { net: true });
    expect(plan.size).toBeLessThanOrEqual(5);
    expect(new Set([...plan.values()].flat()).size).toBe(40);
  });
  it('opens no more than there is room for, but uses what is open', () => {
    const lists: Record<string, string[]> = { a: ['r1'], b: ['r2'], c: ['r3'] };
    const plan = planReads(['a', 'b', 'c'], (p) => lists[p]!, ['def'], { spare: 1, isOpen: (u) => u === 'r3' });
    expect(plan.has('r3')).toBe(true);
    expect([...plan.keys()].filter((u) => u === 'r1' || u === 'r2')).toHaveLength(1);
    expect(new Set([...plan.values()].flat()).size).toBe(3);
  });
});

describe('Router', () => {
  const [me, bob] = [someone(), someone()];
  const store = new EventStore();
  store.add(me.sign(10002, '', [['r', 'wss://w.example.com', 'write'], ['r', 'wss://r.example.com', 'read']]));
  store.add(bob.sign(10002, '', [['r', 'wss://bob-in.example.com', 'read'], ['r', 'wss://bob-out.example.com', 'write'], ['r', 'ws://192.168.0.1']]));
  store.add(bob.sign(10050, '', [['relay', 'wss://dm.example.com']]));
  const router = new Router(store, { defaults: ['wss://d.example.com'], indexers: ['wss://i.example.com'], normalize: (u) => normalizeRelayUrl(u) });
  it('reads from write relays', () => {
    expect(router.requests([{ kinds: [1], authors: [bob.pk] }])).toEqual(['wss://bob-out.example.com', 'wss://d.example.com'].map((url) => ({ url, filters: [{ kinds: [1], authors: [bob.pk] }] })));
  });
  it('delivers replies to the inbox of whoever is tagged', () => {
    expect(router.publishTargets(me.sign(1, 'hi', [['p', bob.pk]])).sort()).toEqual(['wss://bob-in.example.com', 'wss://w.example.com']);
  });
  it('sends lists to indexers too and gift wraps only to the private inbox', () => {
    expect(router.publishTargets(me.sign(3, ''))).toContain('wss://i.example.com');
    expect(router.publishTargets(someone().sign(1059, 'x', [['p', bob.pk]]))).toEqual(['wss://dm.example.com']);
    expect(router.publishTargets(someone().sign(1059, 'x', [['p', me.pk]]))).toEqual([]);
  });
});
