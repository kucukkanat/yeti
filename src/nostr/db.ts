import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { NostrEvent, Filter } from './types.ts';
import { isReplaceable, Kind } from './types.ts';
import type { PublishJob } from './publish-queue.ts';
import { nowSeconds } from '../lib/time.ts';

interface Row {
  id: string;
  event: NostrEvent;
  /** Denormalised for indexes. */
  kind: number;
  pubkey: string;
  at: number;
  refs: string[];
  /** 1 for events the owner of this device wrote: never pruned. */
  own: 0 | 1;
}
interface Schema extends DBSchema {
  events: { key: string; value: Row; indexes: { kind: [number, number]; author: [string, number, number]; refs: string; own: number } };
  outbox: { key: string; value: PublishJob };
  kv: { key: string; value: unknown };
}

/**
 * Walks back through time in growing windows. One request per window is many times faster than a cursor,
 * which needs a round trip for every row. Resolves with how far back the answer is complete, 0 for all of it.
 */
async function newestFirst(read: (from: number, to: number) => Promise<Row[]>, since: number, until: number, limit: number, maxScan: number, take: (r: Row) => boolean): Promise<number> {
  let to = Math.min(until, nowSeconds() + 86400);
  let left = limit;
  let scanned = 0;
  for (let span = 3 * 3600; to >= since && left > 0 && scanned < maxScan; span *= 4) {
    const from = span > 2e7 ? since : Math.max(since, to - span);
    const rows = await read(from, to);
    scanned += rows.length;
    for (let i = rows.length - 1; i >= 0; i--) if (take(rows[i]!) && --left === 0) return rows[i]!.at;
    to = from - 1;
  }
  return to < since ? 0 : to + 1;
}

/** Ephemeral-by-nature events that are not worth disk space. */
const SKIP = new Set<number>([Kind.BlossomAuth, 22242, 27235]);
const MAX_ROWS = 12000;
/** Most rows of a kind. Lists of people followed are up to a hundred times the size of a note. */
const SHARES: [kind: number, max: number][] = [
  [Kind.Contacts, 100],
  [Kind.FollowPack, 150],
  [Kind.Reaction, 5000],
  [Kind.Profile, 3000],
  [Kind.RelayList, 3000],
  [Kind.DmRelays, 2000],
];

/** IndexedDB copy of the event store, the publish queue and small app state. Every call degrades to a no-op if storage is blocked. */
export class Database {
  private dbp: Promise<IDBPDatabase<Schema> | null>;
  private puts = new Map<string, Row>();
  private deletes = new Set<string>();
  private timer?: ReturnType<typeof setTimeout>;
  private loaded = new Set<string>();
  /** Signed out here. Whatever was still at work for them must not write anything new. */
  private left = new Set<string>();

  constructor(name: string) {
    this.dbp = this.open(name);
    if (typeof document !== 'undefined')
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') void this.flush();
      });
  }
  private open(name: string): Promise<IDBPDatabase<Schema> | null> {
    return openDB<Schema>(name, 1, {
      // iOS drops the connection of an app that was in the background for long. Without this nothing would be saved until a restart.
      terminated: () => void (this.dbp = this.open(name)),
      upgrade(d) {
        const s = d.createObjectStore('events', { keyPath: 'id' });
        s.createIndex('kind', ['kind', 'at']);
        s.createIndex('author', ['pubkey', 'kind', 'at']);
        s.createIndex('refs', 'refs', { multiEntry: true });
        s.createIndex('own', 'own');
        d.createObjectStore('outbox', { keyPath: 'id' });
        d.createObjectStore('kv');
      },
    }).catch(() => null);
  }

  save(event: NostrEvent, own: boolean) {
    if (SKIP.has(event.kind)) return;
    const refs = event.kind === Kind.Contacts ? [] : event.tags.flatMap((t) => (t[0]?.length === 1 && t[1] ? [`${t[0]}:${t[1]}`] : []));
    this.deletes.delete(event.id);
    this.puts.set(event.id, { id: event.id, event, kind: event.kind, pubkey: event.pubkey, at: event.created_at, refs: [...new Set(refs)], own: own ? 1 : 0 });
    this.schedule();
  }
  forget(id: string) {
    this.puts.delete(id);
    this.deletes.add(id);
    this.schedule();
  }
  private schedule() {
    this.timer ??= setTimeout(() => void this.flush(), 400);
  }
  /** Lets filters be read again, after something was dropped from memory. */
  forgetReads() {
    this.loaded.clear();
  }
  async flush(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    const puts = [...this.puts.values()];
    const deletes = [...this.deletes];
    this.puts.clear();
    this.deletes.clear();
    if (!puts.length && !deletes.length) return;
    const db = await this.dbp;
    if (!db) return;
    try {
      const tx = db.transaction('events', 'readwrite', { durability: 'relaxed' });
      for (const r of puts) void tx.store.put(r).catch(() => undefined);
      for (const id of deletes) void tx.store.delete(id).catch(() => undefined);
      await tx.done;
    } catch {
      // Full disk or private mode: the app keeps working from memory.
    }
  }

  /**
   * Reads cached events matching a filter. Newest first, at most `limit` (default 200) per key.
   * Pass once: true to skip filters already read in this session.
   */
  async load(filter: Filter, opts: { once?: boolean } = {}): Promise<NostrEvent[]> {
    const key = JSON.stringify(filter);
    if (opts.once && this.loaded.has(key)) return [];
    if (opts.once) this.loaded.add(key);
    const db = await this.dbp;
    if (!db) return [];
    const limit = filter.limit ?? 200;
    const until = filter.until ?? Number.MAX_SAFE_INTEGER;
    const since = filter.since ?? 0;
    try {
      const tx = db.transaction('events', 'readonly');
      const rows = new Map<string, NostrEvent>();
      /** Kinds and authors are read one by one. Where one of them stopped early, older ones of the others would leave a hole. */
      let edge = 0;
      const deep = (at: number) => (edge = Math.max(edge, at));
      const take = (r: Row | undefined) => {
        if (!r) return false;
        if (filter.kinds && !filter.kinds.includes(r.kind)) return false;
        if (filter.authors && !authors!.has(r.pubkey)) return false;
        if (r.at > until || r.at < since) return false;
        rows.set(r.id, r.event);
        return true;
      };
      const authors = filter.authors && new Set(filter.authors);
      const refs = Object.entries(filter).flatMap(([k, v]) => (k.startsWith('#') && Array.isArray(v) ? (v as string[]).map((x) => `${k.slice(1)}:${x}`) : []));
      if (filter.ids) {
        for (const r of await Promise.all(filter.ids.map((id) => tx.store.get(id)))) take(r);
      } else if (refs.length) {
        const found = await Promise.all(refs.map((r) => tx.store.index('refs').getAll(r, 1000)));
        for (const r of found.flat()) take(r);
      } else if (authors && authors.size <= 40 && filter.kinds) {
        await Promise.all(
          [...authors].flatMap((a) =>
            filter.kinds!.map(async (k) => {
              const range = (from: number, to: number) => tx.store.index('author').getAll(IDBKeyRange.bound([a, k, from], [a, k, to]));
              if (isReplaceable(k)) take((await range(since, until)).at(-1));
              else deep(await newestFirst(range, since, until, limit, Infinity, take));
            }),
          ),
        );
      } else if (filter.kinds) {
        await Promise.all(filter.kinds.map(async (k) => deep(await newestFirst((from, to) => tx.store.index('kind').getAll(IDBKeyRange.bound([k, from], [k, to])), since, until, limit, 3000, take))));
      }
      return [...rows.values()].filter((e) => e.created_at >= edge || isReplaceable(e.kind)).sort((a, b) => b.created_at - a.created_at);
    } catch {
      return [];
    }
  }

  /**
   * Keeps the cache to a size that opens quickly. The owner's events always stay. Of the rest, each kind has its
   * share, and beyond the total the oldest reactions, reposts and notes go first.
   */
  async prune(): Promise<void> {
    const db = await this.dbp;
    if (!db) return;
    try {
      const tx = db.transaction('events', 'readwrite', { durability: 'relaxed' });
      const kinds = tx.store.index('kind');
      const span = (kind: number) => IDBKeyRange.bound([kind, 0], [kind, Number.MAX_SAFE_INTEGER]);
      const drop = async (kind: number, extra: number) => {
        let left = extra;
        let c = left > 0 ? await kinds.openCursor(span(kind)) : null;
        while (c && left > 0) {
          if (!c.value.own) {
            await c.delete();
            left--;
          }
          c = await c.continue();
        }
        return extra - left;
      };
      for (const [kind, max] of SHARES) await drop(kind, (await kinds.count(span(kind))) - max);
      let extra = (await tx.store.count()) - MAX_ROWS;
      for (const kind of [Kind.Reaction, Kind.Repost, Kind.Note]) if (extra > 0) extra -= await drop(kind, extra);
      await tx.done;
      // What was read before may be gone, and what is gone from memory may have to be read again.
      this.loaded.clear();
    } catch {
      // Try again later.
    }
  }

  async get<T>(key: string): Promise<T | undefined> {
    return (await this.dbp)?.get('kv', key).catch(() => undefined) as Promise<T | undefined>;
  }
  async set(key: string, value: unknown): Promise<void> {
    for (const p of this.left) if (key.includes(p)) return;
    await (await this.dbp)?.put('kv', value, key).catch(() => undefined);
  }
  async del(key: string): Promise<void> {
    await (await this.dbp)?.delete('kv', key).catch(() => undefined);
  }

  /** Someone who comes back may be written about again. */
  welcome(pubkey: string) {
    this.left.delete(pubkey);
  }
  /** After signing out: nothing stays that says who used this device. Their public notes become notes like any other. */
  async forgetAccount(pubkey: string): Promise<void> {
    this.left.add(pubkey);
    await this.flush();
    const db = await this.dbp;
    if (!db) return;
    try {
      const kv = db.transaction('kv', 'readwrite');
      for (const k of await kv.store.getAllKeys()) if (k.includes(pubkey)) void kv.store.delete(k);
      await kv.done;
      const tx = db.transaction('events', 'readwrite');
      for (const r of await tx.store.index('own').getAll(1)) if (r.pubkey === pubkey) void tx.store.put({ ...r, own: 0 });
      await tx.done;
    } catch {
      // Storage is blocked, so there is nothing in it either.
    }
  }

  async jobs(): Promise<PublishJob[]> {
    return (await (await this.dbp)?.getAll('outbox').catch(() => [])) ?? [];
  }
  async putJob(job: PublishJob): Promise<void> {
    await (await this.dbp)?.put('outbox', job).catch(() => undefined);
  }
  async deleteJob(id: string): Promise<void> {
    await (await this.dbp)?.delete('outbox', id).catch(() => undefined);
  }
  async close() {
    await this.flush();
    (await this.dbp)?.close();
  }
}
