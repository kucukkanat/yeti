import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { NostrEvent, Filter } from './types.ts';
import { isReplaceable, isAddressable, Kind } from './types.ts';
import type { PublishJob } from './publish-queue.ts';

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

/** Ephemeral-by-nature events that are not worth disk space. */
const SKIP = new Set<number>([Kind.BlossomAuth, 22242, 27235]);
const MAX_ROWS = 12000;

/** IndexedDB copy of the event store, the publish queue and small app state. Every call degrades to a no-op if storage is blocked. */
export class Database {
  private dbp: Promise<IDBPDatabase<Schema> | null>;
  private puts = new Map<string, Row>();
  private deletes = new Set<string>();
  private timer?: ReturnType<typeof setTimeout>;
  private loaded = new Set<string>();

  constructor(name: string) {
    this.dbp = openDB<Schema>(name, 1, {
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
    if (typeof document !== 'undefined')
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') void this.flush();
      });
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
        const jobs = [...authors].flatMap((a) =>
          filter.kinds!.map(async (k) => {
            let left = isReplaceable(k) ? 1 : limit;
            let c = await tx.store.index('author').openCursor(IDBKeyRange.bound([a, k, since], [a, k, until]), 'prev');
            while (c && left > 0) {
              if (take(c.value)) left--;
              c = await c.continue();
            }
          }),
        );
        await Promise.all(jobs);
      } else if (filter.kinds) {
        await Promise.all(
          filter.kinds.map(async (k) => {
            let left = limit;
            let scanned = 0;
            let c = await tx.store.index('kind').openCursor(IDBKeyRange.bound([k, since], [k, until]), 'prev');
            while (c && left > 0 && scanned++ < 3000) {
              if (take(c.value)) left--;
              c = await c.continue();
            }
          }),
        );
      }
      return [...rows.values()].sort((a, b) => b.created_at - a.created_at);
    } catch {
      return [];
    }
  }

  /** Drops the oldest notes and reactions once the cache is large. Keeps profiles, lists and the owner's events. */
  async prune(): Promise<void> {
    const db = await this.dbp;
    if (!db) return;
    try {
      let extra = (await db.count('events')) - MAX_ROWS;
      if (extra <= 0) return;
      const tx = db.transaction('events', 'readwrite');
      for (const kind of [Kind.Reaction, Kind.Repost, Kind.Note]) {
        let c = await tx.store.index('kind').openCursor(IDBKeyRange.bound([kind, 0], [kind, Number.MAX_SAFE_INTEGER]));
        while (c && extra > 0) {
          if (!c.value.own && !isReplaceable(kind) && !isAddressable(kind)) {
            await c.delete();
            extra--;
          }
          c = await c.continue();
        }
      }
      await tx.done;
    } catch {
      // Try again next start.
    }
  }

  async get<T>(key: string): Promise<T | undefined> {
    return (await this.dbp)?.get('kv', key).catch(() => undefined) as Promise<T | undefined>;
  }
  async set(key: string, value: unknown): Promise<void> {
    await (await this.dbp)?.put('kv', value, key).catch(() => undefined);
  }
  async del(key: string): Promise<void> {
    await (await this.dbp)?.delete('kv', key).catch(() => undefined);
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
