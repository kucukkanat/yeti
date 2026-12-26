import type { AddressInfo } from 'node:net';
import { WebSocketServer } from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import type { NostrClient } from '@/nostr/client';
import { Pool } from '@/nostr/pool';
import { Relay } from '@/nostr/relay';
import type { NostrEvent } from '@/nostr/types';
import type { MockRelay } from '../mock-relay/relay';
import { makeClient, relay, someone, until, sleep } from './helpers';

const cleanup: (() => unknown)[] = [];
const track = <T,>(x: T, stop: (x: T) => unknown): T => {
  cleanup.unshift(() => stop(x));
  return x;
};
const aRelay = async (o?: Parameters<typeof relay>[0]) => track(await relay(o), (r: MockRelay) => r.stop());
const aClient = (urls: string[], extra?: Parameters<typeof makeClient>[1]) => track(makeClient(urls, extra), (c: NostrClient) => c.destroy());
afterEach(async () => {
  for (const c of cleanup.splice(0)) await c();
});

describe('Pool', () => {
  it('reconnects after a drop and picks up what it missed', async () => {
    const r = await aRelay();
    const a = someone();
    const pool = track(new Pool({ allowLocal: true, baseDelay: 30, maxDelay: 100 }), (p) => p.destroy());
    const got = new Set<string>();
    pool.subscribe([{ url: r.url, filters: [{ kinds: [1] }] }], { onevent: (e: NostrEvent) => got.add(e.content) });
    r.add(a.sign(1, 'before'));
    await until(() => got.has('before'));
    const url = r.url;
    await r.stop();
    r.add(a.sign(1, 'while away'));
    await until(() => pool.statuses.get()[url] === 'waiting');
    await sleep(80);
    await r.start();
    await until(() => got.has('while away'));
    expect(pool.statuses.get()[url]).toBe('open');
    // The replay asked only for the gap.
    expect(r.requests.at(-1)![0]!.since).toBeGreaterThan(0);
  });

  it('finishes when a relay is unreachable or silent', async () => {
    const r = await aRelay({ latency: 5000 });
    const pool = track(new Pool({ allowLocal: true, eoseMs: 150, baseDelay: 500 }), (p) => p.destroy());
    const answered: [string, boolean][] = [];
    await new Promise<void>((done) =>
      pool.subscribe([{ url: r.url, filters: [{}] }, { url: 'ws://localhost:1', filters: [{}] }], { onevent: () => undefined, oneose: (u, ok) => answered.push([u, ok]), ondone: done }),
    );
    expect(answered.map((x) => x[1])).toEqual([false, false]);
  });

  it('remembers relays that are closed to us or cannot be reached', async () => {
    const locked = await aRelay({ requireAuth: true });
    const pool = track(new Pool({ allowLocal: true, eoseMs: 300, baseDelay: 10, maxDelay: 20 }), (p) => p.destroy());
    const dead = 'ws://localhost:1';
    pool.subscribe([{ url: locked.url, filters: [{}] }, { url: dead, filters: [{}] }], { onevent: () => undefined });
    await until(() => pool.bad.has(locked.url) && pool.bad.has(dead));
    expect(pool.health(locked.url)).toBeLessThan(0);
    // Known from an earlier visit, before anything was tried.
    const next = track(new Pool({ allowLocal: true }), (p) => p.destroy());
    next.bad.set(dead, Date.now() - 3600_000);
    expect(next.health(dead)).toBeLessThan(0);
    next.bad.set(dead, Date.now() - 48 * 3600_000);
    expect(next.health(dead)).toBe(0);
  });

  it('does not blame relays when nothing can be reached', async () => {
    const pool = track(new Pool({ allowLocal: true, baseDelay: 5, maxDelay: 5 }), (p) => p.destroy());
    pool.subscribe([{ url: 'ws://localhost:1', filters: [{}] }], { onevent: () => undefined });
    await until(() => pool.health('ws://localhost:1') < -3);
    expect(pool.bad.size).toBe(0);
  });

  it('backs off from a relay that lets us in and hangs up', async () => {
    const wss = new WebSocketServer({ port: 0 });
    let n = 0;
    wss.on('connection', (s) => {
      n++;
      setTimeout(() => s.close(), 5);
    });
    const verdicts: boolean[] = [];
    const flapping = track(new Relay(`ws://localhost:${(wss.address() as AddressInfo).port}`, { baseDelay: 5, onverdict: (v) => verdicts.push(v) }), (x) => x.destroy());
    cleanup.push(() => wss.close());
    const answers: boolean[] = [];
    flapping.subscribe([{ kinds: [1] }], { onevent: () => undefined, oneose: (ok) => answers.push(ok) });
    await sleep(1500);
    expect(n).toBeLessThan(7);
    expect(flapping.failures).toBe(n);
    expect(verdicts).toContain(false);
    expect(verdicts).not.toContain(true);
    // Nobody waits for it.
    expect(answers).toEqual([false]);
  });
  it('does not hold a lost connection against a relay that worked', async () => {
    const r = await aRelay();
    const verdicts: boolean[] = [];
    const x = track(new Relay(r.url, { baseDelay: 10, onverdict: (v) => verdicts.push(v) }), (y) => y.destroy());
    x.subscribe([{ kinds: [1] }], { onevent: () => undefined, oneose: () => undefined });
    await until(() => verdicts.length === 1);
    r.dropConnections();
    await until(() => verdicts.length === 2);
    x.refresh();
    await until(() => verdicts.length === 3);
    expect(x.failures).toBe(0);
    expect(verdicts).toEqual([true, true, true]);
  });

  it('tells only chosen relays who is there', async () => {
    const main = await aRelay();
    const [evil, own] = [await aRelay({ requireAuth: true }), await aRelay({ requireAuth: true })];
    const c = aClient([main.url]);
    const me = await c.session.createAccount();
    const wanted = someone().sign(1, 'members only');
    evil.add(wanted);
    // As from a quote that names a relay of its writer's choice.
    c.needEvent(wanted.id, [evil.url]);
    await until(() => evil.requests.length > 0);
    await until(() => c.pool.health(evil.url) < 0);
    expect((await c.pool.publish(evil.url, await (await c.session.signer()).signEvent({ kind: 1, created_at: 1, tags: [], content: 'x' }))).ok).toBe(false);
    expect(evil.authenticated).toEqual([]);
    await c.actions.changeRelay(own.url, { read: true, write: true });
    own.add(wanted);
    await c.fetch([{ ids: [wanted.id] }], { relays: [own.url] });
    expect(own.authenticated).toEqual([me]);
    expect(c.store.has(wanted.id)).toBe(true);
  });

  it('gives up unused connections when there are too many', async () => {
    const relays = await Promise.all([aRelay(), aRelay(), aRelay()]);
    const pool = track(new Pool({ allowLocal: true, cap: 2 }), (p) => p.destroy());
    const ask = (r: MockRelay) => new Promise<() => void>((done) => { const s = pool.subscribe([{ url: r.url, filters: [{}] }], { onevent: () => undefined, ondone: () => done(() => s.close()) }); });
    (await ask(relays[0]!))();
    await ask(relays[1]!);
    expect(pool.spare()).toBe(1);
    await ask(relays[2]!);
    await until(() => relays[0]!.connections === 0);
    expect(relays[1]!.connections).toBe(1);
    expect(pool.spare()).toBe(0);
  });

  it('signs in only when a relay insists', async () => {
    const locked = await aRelay({ requireAuth: true });
    const c = aClient([locked.url]);
    const pk = await c.session.createAccount();
    const other = someone();
    locked.add(other.sign(1, 'members only'));
    await c.fetch([{ kinds: [1] }]);
    await until(() => c.store.query({ kinds: [1] }).length === 1);
    expect(locked.authenticated).toEqual([pk]);
    const e = await c.actions.post({ content: 'me too' });
    await until(() => locked.events.has(e.id));
  });
});

describe('NostrClient', () => {
  it('drops forged and unrequested events', async () => {
    const r = await aRelay();
    const a = someone();
    const forged = { ...a.sign(1, 'real'), content: 'fake' };
    r.events.set(forged.id, forged);
    r.add(a.sign(1, 'fine'));
    const c = aClient([r.url]);
    await c.fetch([{ kinds: [1] }]);
    expect(c.store.query({ kinds: [1] }).map((e) => e.content)).toEqual(['fine']);
  });

  it('reads each author from their own relays', async () => {
    const [main, far] = [await aRelay(), await aRelay()];
    const a = someone();
    main.add(a.sign(10002, '', [['r', far.url]]));
    far.add(a.sign(1, 'only on far'));
    const c = aClient([main.url]);
    const t = c.timeline('x', { filter: { kinds: [1], authors: [a.pk] } });
    track(t.retain(), (off) => off());
    await until(() => t.state.get().items.length === 1);
    expect(t.state.get().items[0]!.event!.content).toBe('only on far');
  });

  it('paints from disk without a network', async () => {
    const r = await aRelay();
    const a = someone();
    r.add(a.sign(1, 'cached'));
    const c1 = aClient([r.url]);
    await c1.fetch([{ kinds: [1] }]);
    await c1.db.flush();
    await r.stop();
    const c2 = aClient([r.url], { storage: c1.config.storage });
    const t = c2.timeline('x', { filter: { kinds: [1], authors: [a.pk] } });
    track(t.retain(), (off) => off());
    await until(() => t.state.get().items.length === 1);
    await until(() => t.state.get().offline);
  });

  it('counts reactions once per person and shows mine at once', async () => {
    const r = await aRelay();
    const [a, b] = [someone(), someone()];
    const note = a.sign(1, 'n');
    for (const e of [note, b.sign(7, '+', [['e', note.id]]), b.sign(7, '+', [['e', note.id]], 5), b.sign(1, 're', [['e', note.id, '', 'root']]), b.sign(7, '-', [['e', note.id]], 9)]) r.add(e);
    const c = aClient([r.url]);
    const pk = await c.session.createAccount();
    await c.fetch([{ ids: [note.id] }]);
    c.needStats(note.id);
    c.watchStats(note.id, () => undefined);
    await until(() => c.noteStats(note.id).likes === 1);
    expect(c.noteStats(note.id)).toMatchObject({ replies: 1, liked: false });
    const done = c.actions.setLiked(note, true);
    expect(c.noteStats(note.id)).toMatchObject({ likes: 2, liked: true });
    await done;
    await until(() => r.received.some((e) => e.kind === 7 && e.pubkey === pk));
    // Tapping quickly ends in the last state.
    void c.actions.setLiked(note, false);
    void c.actions.setLiked(note, true);
    await c.actions.setLiked(note, false);
    await until(() => !c.actions.overlay.get()[`like:${note.id}`] && !c.noteStats(note.id).liked);
    await until(() => ![...r.events.values()].some((e) => e.kind === 7 && e.pubkey === pk));
  });
});

describe('contact list safety', () => {
  it('merges with the version on relays and keeps unknown tags', async () => {
    const r = await aRelay();
    const c = aClient([r.url]);
    const me = someone();
    const [x, y, z] = [someone().pk, someone().pk, someone().pk];
    await c.session.importSecret(Buffer.from(me.sk).toString('hex'));
    r.add(me.sign(3, 'legacy', [['p', x, 'wss://hint.example', 'pet'], ['odd', '1']], 100));
    await Promise.all([c.actions.follow([y]), c.actions.follow([z])]);
    const latest = c.store.replaceable(3, me.pk)!;
    expect(latest.content).toBe('legacy');
    expect(latest.tags).toEqual([['p', x, 'wss://hint.example', 'pet'], ['odd', '1'], ['p', y], ['p', z]]);
    await c.actions.unfollow([x]);
    expect(c.actions.contactsOf(me.pk)).toEqual([y, z]);
  });
  it('refuses to edit blind when no relay answers, and undoes the optimistic state', async () => {
    const c = aClient(['ws://localhost:1']);
    await c.session.importSecret(Buffer.from(someone().sk).toString('hex'));
    const y = someone().pk;
    const p = c.actions.follow([y]);
    expect(c.actions.isFollowing(y)).toBe(true);
    await expect(p).rejects.toThrow('offline');
    expect(c.actions.isFollowing(y)).toBe(false);
  });
});

describe('PublishQueue', () => {
  it('delivers after the relay comes back, across a restart', async () => {
    const r = await aRelay();
    const url = r.url;
    await r.stop();
    const c1 = aClient([url]);
    await c1.session.createAccount();
    const e = await c1.actions.post({ content: 'written offline' });
    expect(c1.queue.deliveries.get()[e.id]).toBe('sending');
    expect(c1.store.has(e.id)).toBe(true);
    await sleep(50);
    await c1.destroy();
    await r.start();
    const c2 = aClient([url], { storage: c1.config.storage });
    await c2.start();
    await until(() => r.events.has(e.id));
    await until(async () => (await c2.db.jobs()).length === 0);
    expect(c2.queue.deliveries.get()[e.id]).toBe('sent');
  });
  it('reports a refusal once and does not retry it', async () => {
    const r = await aRelay({ refuse: () => 'blocked: not here' });
    const c = aClient([r.url]);
    await c.session.createAccount();
    const failed: string[] = [];
    c.queue.onfailed = (_e, why) => failed.push(why);
    const e = await c.actions.post({ content: 'x' });
    await until(() => c.queue.deliveries.get()[e.id] === 'failed');
    await sleep(200);
    expect(failed).toEqual(['blocked: not here']);
    expect(r.received).toHaveLength(1);
  });
});

it('a forged copy of a known note never leaves the client', async () => {
  const r = await relay();
  const c = makeClient([r.url]);
  const e = someone().sign(1, 'real');
  r.add(e);
  await c.fetch([{ ids: [e.id] }]);
  r.events.set(e.id, { ...e, content: 'forged' });
  const again = await c.fetch([{ ids: [e.id] }]);
  expect(again.events[0]?.event.content).toBe('real');
});
