import { afterEach, describe, expect, it } from 'vitest';
import type { NostrClient } from '@/nostr/client';
import type { Timeline } from '@/nostr/timeline';
import type { MockRelay } from '../mock-relay/relay';
import { makeClient, relay, someone, until } from './helpers';

let r: MockRelay;
let c: NostrClient;
const later: (() => unknown)[] = [];
afterEach(async () => {
  later.splice(0).forEach((f) => f());
  await c.destroy();
  await r.stop();
});
const open = (t: Timeline) => {
  later.push(t.retain());
  return t;
};
const texts = (t: Timeline) => t.state.get().items.map((i) => i.event?.content);
const now = () => Math.floor(Date.now() / 1000);

describe('Timeline', () => {
  it('holds new notes back until asked, but shows my own at once', async () => {
    r = await relay();
    c = makeClient([r.url]);
    const me = await c.session.createAccount();
    const a = someone();
    r.add(a.sign(1, 'one', [], now() - 100));
    const t = open(c.timeline('f', { filter: { kinds: [1, 6], authors: [a.pk, me] } }));
    await until(() => t.state.get().status === 'ready');
    expect(texts(t)).toEqual(['one']);
    const before = t.state.get().items[0];
    r.add(a.sign(1, 'two', [], now() - 50));
    r.add(a.sign(1, 'three', [], now() - 40));
    await until(() => t.state.get().newCount === 2);
    expect(texts(t)).toEqual(['one']);
    expect(t.state.get().items[0]).toBe(before);
    expect(t.state.get().newAuthors).toEqual([a.pk]);
    await c.actions.post({ content: 'mine' });
    expect(texts(t)).toEqual(['mine', 'one']);
    t.showNew();
    expect(texts(t)).toEqual(['mine', 'three', 'two', 'one']);
    expect(t.state.get().newCount).toBe(0);
  });

  it('pages back without gaps when relays are uneven', async () => {
    r = await relay();
    const r2 = await relay();
    later.push(() => void r2.stop());
    c = makeClient([r.url, r2.url]);
    const [a, b] = [someone(), someone()];
    // Busy relay: 60 recent notes. Quiet relay: 20 notes going back much further.
    for (let i = 0; i < 60; i++) r.add(a.sign(1, `a${i}`, [], 100000 - i));
    for (let i = 0; i < 20; i++) r2.add(b.sign(1, `b${i}`, [], 100000 - i * 10));
    const t = open(c.timeline('f', { filter: { kinds: [1] }, pageSize: 15 }));
    await until(() => t.state.get().status === 'ready');
    const check = () => {
      const items = t.state.get().items;
      const oldest = items.at(-1)!.at;
      const should = [...Array(60).keys()].filter((i) => 100000 - i >= oldest).length + [...Array(20).keys()].filter((i) => 100000 - i * 10 >= oldest).length;
      expect(items.length).toBe(should);
    };
    check();
    for (let i = 0; i < 12 && !t.state.get().end; i++) {
      await t.loadMore();
      check();
    }
    expect(t.state.get().end).toBe(true);
    expect(t.state.get().items).toHaveLength(80);
  });

  it('closes the hole between cached and fresh notes', async () => {
    r = await relay();
    const a = someone();
    for (let i = 0; i < 5; i++) r.add(a.sign(1, `old${i}`, [], 1000 - i));
    const first = makeClient([r.url]);
    await first.fetch([{ kinds: [1], authors: [a.pk] }]);
    await first.destroy();
    for (let i = 0; i < 25; i++) r.add(a.sign(1, `new${i}`, [], 5000 - i));
    c = makeClient([r.url], { storage: first.config.storage });
    const t = open(c.timeline('f', { filter: { kinds: [1], authors: [a.pk] }, pageSize: 10 }));
    await until(() => t.state.get().status === 'ready');
    expect(texts(t)[0]).toBe('old0');
    expect(t.state.get().newCount).toBe(10);
    t.showNew();
    expect(texts(t)).toEqual([...Array(10).keys()].map((i) => `new${i}`));
    while (!t.state.get().end) await t.loadMore();
    expect(t.state.get().items).toHaveLength(30);
  });

  it('does not mistake a note fetched for something else for a cached feed', async () => {
    r = await relay();
    c = makeClient([r.url]);
    const a = someone();
    for (let i = 0; i < 6; i++) r.add(a.sign(1, `n${i}`, i === 3 ? [['t', 'x']] : [], 1000 - i));
    await c.fetch([{ kinds: [1], '#t': ['x'] }]);
    expect(c.store.size).toBe(1);
    const t = open(c.timeline('f', { filter: { kinds: [1], authors: [a.pk] } }));
    await until(() => t.state.get().status === 'ready');
    expect(texts(t)).toEqual(['n0', 'n1', 'n2', 'n3', 'n4', 'n5']);
    expect(t.state.get().newCount).toBe(0);
  });

  it('does not settle on a first page that better addresses have replaced', async () => {
    r = await relay();
    const home = await relay({ latency: 250 });
    later.push(() => void home.stop());
    c = makeClient([r.url]);
    const a = someone();
    r.add(a.sign(10002, '', [['r', home.url, 'write']], now() - 500));
    r.add(a.sign(1, 'old', [], now() - 400));
    home.add(a.sign(1, 'old and new', [], now() - 100));
    // Checking a signature takes a while on a phone; the answers of the first request are still in line.
    const ingest = c.ingest.bind(c);
    c.ingest = (e, url) => (e.content === 'old' ? new Promise((f) => setTimeout(f, 200)).then(() => ingest(e, url)) : ingest(e, url));
    const t = open(c.timeline('f', { filter: { kinds: [1], authors: [a.pk] } }));
    await until(() => t.state.get().status === 'ready');
    await until(() => c.store.query({ kinds: [1] }).length === 2);
    expect(t.state.get().newCount).toBe(0);
    expect(texts(t)).toEqual(['old and new', 'old']);
  });

  it('is not held up by a note from the future', async () => {
    r = await relay();
    c = makeClient([r.url]);
    const [a, fast] = [someone(), someone()];
    r.add(a.sign(1, 'today', [], now() - 100));
    r.add(fast.sign(1, 'next year', [], now() + 365 * 86400));
    const t = open(c.timeline('f', { filter: { kinds: [1], authors: [a.pk, fast.pk] } }));
    await until(() => t.state.get().status === 'ready');
    expect(texts(t)).toEqual(['today']);
    // Missed by the live subscription; pulling to refresh finds it.
    const missed = a.sign(1, 'newer', [], now() - 50);
    r.events.set(missed.id, missed);
    await t.refresh();
    expect(texts(t)).toEqual(['newer', 'today']);
    expect(t.state.get().newCount).toBe(0);
  });

  it('gets past a whole page of notes from the future', async () => {
    r = await relay();
    c = makeClient([r.url]);
    const [a, flood] = [someone(), someone()];
    for (let i = 0; i < 12; i++) r.add(flood.sign(1, `f${i}`, [['t', 'x']], now() + 5000 + i));
    r.add(a.sign(1, 'here', [['t', 'x']], now() - 100));
    const t = open(c.timeline('f', { filter: { kinds: [1], '#t': ['x'] }, pageSize: 10 }));
    await until(() => texts(t).join() === 'here');
  });

  it('hides replies, merges reposts and drops muted people', async () => {
    r = await relay();
    c = makeClient([r.url]);
    await c.session.createAccount();
    const [a, b, stranger] = [someone(), someone(), someone()];
    const note = a.sign(1, 'note', [], 100);
    const far = stranger.sign(1, 'from afar', [], 50);
    r.add(note);
    r.add(b.sign(1, 'reply', [['e', note.id, '', 'root']], 110));
    r.add(b.sign(6, JSON.stringify(note), [['e', note.id]], 120));
    r.add(b.sign(6, JSON.stringify(far), [['e', far.id]], 130));
    r.add(b.sign(1, 'b speaks', [], 140));
    const t = open(c.timeline('f', { filter: { kinds: [1, 6], authors: [a.pk, b.pk] } }));
    await until(() => t.state.get().status === 'ready');
    await until(() => texts(t).join() === 'b speaks,from afar,note');
    expect(t.state.get().items[1]!.repost!.pubkey).toBe(b.pk);
    await c.actions.setMuted(b.pk, true);
    expect(texts(t)).toEqual(['note']);
  });
});
