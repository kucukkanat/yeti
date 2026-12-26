import { afterEach, describe, expect, it } from 'vitest';
import type { NostrClient } from '@/nostr/client';
import type { Timeline } from '@/nostr/timeline';
import type { MockRelay } from '../mock-relay/relay';
import { makeClient, relay, sleep, someone, until } from './helpers';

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
  it('leaves the list alone when all that arrives has to wait, and counts what is drawn again', async () => {
    r = await relay();
    c = makeClient([r.url]);
    const a = someone();
    r.add(a.sign(1, 'one', [], now() - 100));
    const t = open(c.timeline('f', { filter: { kinds: [1, 6], authors: [a.pk] } }));
    await until(() => t.state.get().status === 'ready' && t.state.get().items.length === 1);
    const { items } = t.state.get();
    const waiting = a.sign(1, 'two', [], now() - 50);
    r.add(waiting);
    await until(() => t.state.get().newCount === 1);
    expect(t.state.get().items).toBe(items);
    // Taken back before anyone looked.
    c.store.remove(waiting.id);
    c.store.flush();
    expect(t.state.get().newCount).toBe(0);
    let drawn = 0;
    later.push(c.watchStats(items[0]!.id, () => drawn++));
    const before = c.noteStats(items[0]!.id);
    c.actions.overlay.set({ 'like:another': true });
    expect(drawn).toBe(0);
    c.actions.overlay.set({ [`repost:${items[0]!.id}`]: false });
    expect(c.noteStats(items[0]!.id)).toBe(before);
  });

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
    await first.db.set('range:f', { from: 0, to: 1000, who: [a.pk.slice(0, 16)], what: '{"kinds":[1]}' });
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

  it('does not mistake strays on the disk for a cached feed', async () => {
    r = await relay();
    const a = someone();
    r.add(a.sign(1, 'stray', [['t', 'bread']], 1000));
    const first = makeClient([r.url]);
    await first.fetch([{ kinds: [1], authors: [a.pk] }]);
    await first.destroy();
    for (let i = 0; i < 3; i++) r.add(a.sign(1, `new${i}`, [['t', 'bread']], 5000 - i));
    c = makeClient([r.url], { storage: first.config.storage });
    const t = open(c.timeline('topic:bread', { filter: { kinds: [1], '#t': ['bread'] } }));
    await until(() => t.state.get().status === 'ready');
    expect(texts(t)).toEqual(['new0', 'new1', 'new2', 'stray']);
    expect(t.state.get().newCount).toBe(0);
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

  it('leaves out repeats, data and reposts of notes that are gone', async () => {
    r = await relay();
    c = makeClient([r.url], { relayOptions: { baseDelay: 30, eoseMs: 300 } });
    const [bot, a, b] = [someone(), someone(), someone()];
    const spam = 'Buy one, get one: the very best offer of the whole wide year';
    const note = b.sign(1, 'original', [], now() - 500);
    r.add(note);
    r.add(bot.sign(1, spam, [], now() - 10));
    r.add(bot.sign(1, `${spam} `, [], now() - 90000));
    r.add(bot.sign(1, '{"height":1}', [], now() - 11));
    r.add(a.sign(1, 'gm', [], now() - 20));
    r.add(a.sign(1, 'gm', [], now() - 60));
    r.add(a.sign(1, 'gm', [], now() - 86400));
    r.add(a.sign(6, '', [['e', note.id]], now() - 30));
    r.add(a.sign(6, '', [['e', 'f'.repeat(64)]], now() - 40));
    const t = open(c.timeline('f', { filter: { kinds: [1, 6], authors: [a.pk, bot.pk] } }));
    await until(() => t.state.get().status === 'ready' && t.state.get().items.every((i) => i.event));
    expect(texts(t)).toEqual([spam, 'gm', 'original', 'gm']);
  });

  it('pages back without a hole when the cache reaches further for some than for others', async () => {
    r = await relay();
    const [busy, quiet, other] = [someone(), someone(), someone()];
    const authors = [busy.pk, quiet.pk];
    // One note a minute from one person, one repost a day from the other.
    for (let i = 0; i < 150; i++) r.add(busy.sign(1, `n${i}`, [], now() - 60 * (i + 1)));
    for (let i = 0; i < 30; i++) {
      const note = other.sign(1, `o${i}`, [], now() - 86400 * (i + 1) - 50);
      r.add(note);
      r.add(quiet.sign(6, JSON.stringify(note), [['e', note.id]], now() - 86400 * (i + 1) - 10));
    }
    const first = makeClient([r.url]);
    const t1 = first.timeline('home', { filter: { kinds: [1, 6], authors }, pageSize: 20 });
    const off = t1.retain();
    await until(() => t1.state.get().status === 'ready');
    // Looking at one profile puts much older notes on the disk.
    await first.fetch([{ kinds: [1, 6], authors: [quiet.pk] }]);
    await new Promise((f) => setTimeout(f, 1200));
    await first.db.flush();
    off();
    await first.destroy();

    c = makeClient([r.url], { storage: first.config.storage });
    const t = open(c.timeline('home', { filter: { kinds: [1, 6], authors }, pageSize: 20 }));
    const whole = () => {
      const got = texts(t);
      expect(got).toEqual([...Array(got.length).keys()].map((i) => (i < 150 ? `n${i}` : `o${i - 150}`)));
      return got.length;
    };
    await until(() => t.state.get().items.length > 0);
    whole();
    await until(() => t.state.get().status === 'ready');
    // The reader follows the bottom of the list all the way.
    for (let i = 0; i < 20 && !t.state.get().end; i++) {
      t.setAnchor(t.state.get().items.at(-1)!.at);
      await t.loadMore();
      whole();
    }
    expect(whole()).toBe(180);
    expect(t.state.get().newCount).toBe(0);
  });

  it('shows my own note from last time, and what others wrote meanwhile below it', async () => {
    r = await relay();
    const a = someone();
    r.add(a.sign(1, 'old', [], now() - 5000));
    const first = makeClient([r.url]);
    const me = await first.session.createAccount();
    const filter = { kinds: [1, 6], authors: [a.pk, me] };
    const t1 = first.timeline('home', { filter });
    const off = t1.retain();
    await until(() => t1.state.get().status === 'ready');
    await new Promise((f) => setTimeout(f, 1200));
    await first.db.set('range:home', { from: 0, to: now() - 4000, who: [a.pk, me].map((p) => p.slice(0, 16)), what: '{"kinds":[1,6]}' });
    const mine = await first.actions.post({ content: 'mine' });
    await first.db.flush();
    off();
    await first.destroy();
    r.add(a.sign(1, 'meanwhile', [], now() - 2000));
    c = makeClient([r.url], { storage: first.config.storage });
    // Same person, as after a restart.
    Object.defineProperty(c.session, 'pubkey', { get: () => mine.pubkey });
    const t = open(c.timeline('home', { filter }));
    await until(() => t.state.get().items.length > 0);
    expect(texts(t)[0]).toBe('mine');
    await until(() => texts(t).length === 3);
    expect(texts(t)).toEqual(['mine', 'meanwhile', 'old']);
  });

  const count = (t: Timeline, prefix: string) => texts(t).filter((x) => x?.startsWith(prefix)).length;
  const range = (client: NostrClient, name = 'f') => client.db.get<{ from: number; to: number; who: string[] }>(`range:${name}`);

  it('fills in what someone wrote before they were followed, also down to the very end', async () => {
    r = await relay({ maxPage: 60 });
    c = makeClient([r.url]);
    const [a, b] = [someone(), someone()];
    const base = now();
    for (let i = 0; i < 30; i++) r.add(a.sign(1, `a${i}`, [], base - 1000 - i * 3000));
    for (let i = 0; i < 200; i++) r.add(b.sign(1, `b${i}`, [], base - 500 - i * 300));
    const t = open(c.timeline('f', { filter: { kinds: [1], authors: [a.pk] } }));
    await until(() => t.state.get().end);
    const reading = t.state.get().items[3]!;
    t.setAnchor(reading.at);
    c.timeline('f', { filter: { kinds: [1], authors: [a.pk, b.pk] } });
    // Not before their notes are in does the list count as complete for them.
    await sleep(0);
    await until(() => t.state.get().end && count(t, 'b') + t.state.get().newCount >= 200);
    expect(t.state.get().items).toContain(reading);
    // Nothing went in above the reader.
    expect(t.state.get().items.every((i) => i.at <= base - 1000)).toBe(true);
    t.showNew();
    expect([count(t, 'a'), count(t, 'b')]).toEqual([30, 200]);
    await until(async () => (await range(c))?.who.length === 2);
    const asked = r.requests.length;
    for (let i = 0; i < 10; i++) await t.loadMore();
    expect(r.requests.length).toBe(asked);
    expect(r.requests.flat().every((f) => (f.until ?? 1) >= 0)).toBe(true);

    // Unfollowing asks for nothing.
    c.timeline('f', { filter: { kinds: [1], authors: [a.pk] } });
    await sleep(200);
    expect(count(t, 'b')).toBe(0);
    expect(count(t, 'a')).toBe(30);
    expect(r.requests.length).toBe(asked);
    // And following again brings it all back.
    c.timeline('f', { filter: { kinds: [1], authors: [a.pk, b.pk] } });
    await until(() => count(t, 'b') + t.state.get().newCount === 200);
  });

  it('remembers for whom the stored stretch is complete', async () => {
    r = await relay();
    const [a, b] = [someone(), someone()];
    for (let i = 0; i < 30; i++) r.add(a.sign(1, `a${i}`, [], now() - 1000 - i * 3000));
    for (let i = 0; i < 200; i++) r.add(b.sign(1, `b${i}`, [], now() - 500 - i * 300));
    const first = makeClient([r.url]);
    const t1 = first.timeline('f', { filter: { kinds: [1], authors: [a.pk] } });
    const off = t1.retain();
    await until(async () => !!(await range(first)));
    off();
    await first.destroy();
    // Followed on another device in the meantime.
    c = makeClient([r.url], { storage: first.config.storage });
    const t = open(c.timeline('f', { filter: { kinds: [1], authors: [a.pk, b.pk] } }));
    await until(() => t.state.get().status === 'ready');
    for (let i = 0; i < 5; i++) await t.loadMore();
    await until(() => count(t, 'b') + t.state.get().newCount === 200);
    t.showNew();
    expect([count(t, 'a'), count(t, 'b')]).toEqual([30, 200]);
  });

  it('after a night without a connection nothing is missing, from several relays', async () => {
    r = await relay({ maxPage: 50 });
    const r2 = await relay();
    later.push(() => void r2.stop());
    c = makeClient([r.url, r2.url]);
    const [a, b] = [someone(), someone()];
    for (let i = 0; i < 30; i++) r.add(a.sign(1, `old${i}`, [], now() - 20000 - i));
    const t = open(c.timeline('f', { filter: { kinds: [1], authors: [a.pk, b.pk] } }));
    await until(async () => !!(await range(c)));
    const before = (await range(c))!.to;
    await Promise.all([r.stop(), r2.stop()]);
    await until(() => Object.values(c.pool.statuses.get()).every((s) => s !== 'open'));
    for (let i = 0; i < 100; i++) r.add(a.sign(1, `missed-a${i}`, [], now() - 10000 + i * 10));
    for (let i = 0; i < 130; i++) r2.add(b.sign(1, `missed-b${i}`, [], now() - 10000 + i * 7));
    // One is back long before the other. What it brings must not make the night look complete.
    r.options.latency = 0;
    await r.start();
    await until(() => t.state.get().newCount === 100);
    await sleep(1200);
    expect((await range(c))!.to).toBe(before);
    await r2.start();
    await until(() => t.state.get().newCount === 230);
    t.showNew();
    expect([count(t, 'missed-a'), count(t, 'missed-b'), count(t, 'old')]).toEqual([100, 130, 30]);
    await until(async () => (await range(c))!.to > before);
  });

  it('leaves a very long absence for scrolling, without a hole', async () => {
    r = await relay();
    c = makeClient([r.url]);
    const a = someone();
    for (let i = 0; i < 10; i++) r.add(a.sign(1, `old${i}`, [], now() - 90000 - i));
    const t = open(c.timeline('f', { filter: { kinds: [1], authors: [a.pk] } }));
    await until(() => t.state.get().status === 'ready');
    await r.stop();
    for (let i = 0; i < 600; i++) r.add(a.sign(1, `missed${i}`, [], now() - 80000 + i * 100));
    await r.start();
    await until(() => t.state.get().newCount >= 300);
    await sleep(100);
    t.showNew();
    const whole = () => expect(texts(t)).toEqual([...Array(texts(t).length).keys()].map((i) => (i < 600 ? `missed${599 - i}` : `old${i - 600}`)));
    whole();
    for (let i = 0; i < 40 && !t.state.get().end; i++) {
      await t.loadMore();
      whole();
    }
    expect(texts(t)).toHaveLength(610);
  });

  it('started offline, it catches up when the first relay answers', async () => {
    r = await relay();
    const { url } = r;
    await r.stop();
    c = makeClient([url]);
    const a = someone();
    for (let i = 0; i < 60; i++) r.add(a.sign(1, `n${i}`, [], now() - 100 - i));
    const t = open(c.timeline('f', { filter: { kinds: [1], authors: [a.pk] } }));
    await until(() => t.state.get().offline);
    await r.start();
    await until(() => texts(t).length === 40 && !t.state.get().offline);
    await t.loadMore();
    expect(texts(t)).toHaveLength(60);
  });
});
