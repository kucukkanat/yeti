import type { Filter, NostrEvent } from './types.ts';
import { isAddressable, isEphemeral, isReplaceable, Kind, tagValue } from './types.ts';

export interface Change {
  added: NostrEvent[];
  removed: string[];
}
type Key = string;

/** matchFilters of nostr-tools for one filter that is used many times: lists of hundreds of people are looked up, not walked through. */
export function matcher(filter: Filter): (e: NostrEvent) => boolean {
  const ids = filter.ids && new Set(filter.ids);
  const kinds = filter.kinds && new Set(filter.kinds);
  const authors = filter.authors && new Set(filter.authors);
  const tags = Object.entries(filter).flatMap(([k, v]) => (k.startsWith('#') && Array.isArray(v) ? [[k.slice(1), new Set(v as string[])] as const] : []));
  const { since, until } = filter;
  return (e) =>
    !(ids && !ids.has(e.id)) &&
    !(kinds && !kinds.has(e.kind)) &&
    !(authors && !authors.has(e.pubkey)) &&
    !(since && e.created_at < since) &&
    !(until && e.created_at > until) &&
    tags.every(([name, values]) => e.tags.some((t) => t[0] === name && values.has(t[1]!)));
}

export const replaceKey = (kind: number, pubkey: string, d = ''): Key => `r:${kind}:${pubkey}:${d}`;
export const idKey = (id: string): Key => `i:${id}`;
/** Fires when something with an e tag for this id is added or removed. */
export const refKey = (id: string): Key => `e:${id}`;

export const byNewest = (a: NostrEvent, b: NostrEvent) => b.created_at - a.created_at || (a.id < b.id ? -1 : 1);

/** Kinds that stream by, as opposed to profiles and lists. */
const PASSING = new Set<number>([Kind.Note, Kind.Repost, Kind.Reaction, Kind.GenericRepost]);

/** In-memory source of truth. Only verified events may be added. */
export class EventStore {
  private events = new Map<string, NostrEvent>();
  private relays = new Map<string, Set<string>>();
  private latest = new Map<Key, NostrEvent>();
  private index = new Map<Key, Set<string>>();
  private deleted = new Map<string, Set<string>>();
  private keyWatchers = new Map<Key, Set<() => void>>();
  private filterWatchers = new Set<{ match(e: NostrEvent): boolean; cb(c: Change): void; added: NostrEvent[]; removed: string[] }>();
  private dirtyKeys = new Set<Key>();
  private scheduled = false;
  /** Persistence hook. */
  onchange?: (added: NostrEvent | null, removed: string | null) => void;

  get size() {
    return this.events.size;
  }
  has = (id: string) => this.events.has(id);
  get = (id: string) => this.events.get(id);
  /** Relays an event was seen on, for hints. */
  seenOn = (id: string): string[] => [...(this.relays.get(id) ?? [])];
  markSeen(id: string, url: string) {
    let s = this.relays.get(id);
    if (!s) this.relays.set(id, (s = new Set()));
    s.add(url);
  }

  replaceable = (kind: number, pubkey: string, d = '') => this.latest.get(replaceKey(kind, pubkey, d));

  /** Its author asked for it to be deleted. Without a known author, only when one of `mine` did. */
  isDeleted(id: string, author: string | undefined, mine: (pubkey: string) => boolean): boolean {
    const by = this.deleted.get(id);
    return !!by && (author ? by.has(author) : [...by].some(mine));
  }

  /** Returns true when the event changed anything. */
  add(e: NostrEvent, opts: { persist?: boolean } = {}): boolean {
    if (this.events.has(e.id) || isEphemeral(e.kind)) return false;
    if (this.deleted.get(e.id)?.has(e.pubkey)) return false;
    const expires = Number(tagValue(e, 'expiration'));
    if (expires && expires * 1000 < Date.now()) return false;

    if (isReplaceable(e.kind) || isAddressable(e.kind)) {
      const k = replaceKey(e.kind, e.pubkey, isAddressable(e.kind) ? (tagValue(e, 'd') ?? '') : '');
      const old = this.latest.get(k);
      if (old && (old.created_at > e.created_at || (old.created_at === e.created_at && old.id < e.id))) return false;
      if (old) this.remove(old.id);
      this.latest.set(k, e);
      this.dirtyKeys.add(k);
    }
    this.events.set(e.id, e);
    for (const k of indexKeys(e)) {
      let s = this.index.get(k);
      if (!s) this.index.set(k, (s = new Set()));
      s.add(e.id);
    }
    this.dirtyKeys.add(idKey(e.id));
    for (const t of e.tags) if (t[0] === 'e' && t[1]) this.dirtyKeys.add(refKey(t[1]));
    for (const w of this.filterWatchers) if (w.match(e)) w.added.push(e);
    if (opts.persist !== false) this.onchange?.(e, null);
    if (e.kind === Kind.Delete) this.applyDelete(e);
    this.schedule();
    return true;
  }

  remove(id: string) {
    const e = this.events.get(id);
    if (!e) return;
    this.events.delete(id);
    this.relays.delete(id);
    for (const k of indexKeys(e)) {
      const s = this.index.get(k);
      s?.delete(id);
      if (s && !s.size) this.index.delete(k);
    }
    const rk = replaceKey(e.kind, e.pubkey, isAddressable(e.kind) ? (tagValue(e, 'd') ?? '') : '');
    if (this.latest.get(rk) === e) {
      this.latest.delete(rk);
      this.dirtyKeys.add(rk);
    }
    this.dirtyKeys.add(idKey(id));
    for (const t of e.tags) if (t[0] === 'e' && t[1]) this.dirtyKeys.add(refKey(t[1]));
    for (const w of this.filterWatchers) if (w.match(e)) w.removed.push(id);
    this.onchange?.(null, id);
    this.schedule();
  }

  /**
   * Forgets the notes and reactions that came in first, down to `max` events, without touching the disk.
   * Whatever a screen is watching, and whatever `keep` says, stays.
   */
  trim(max: number, keep: (e: NostrEvent) => boolean): number {
    let extra = this.events.size - max;
    if (extra <= 0) return 0;
    const watched = (e: NostrEvent) => this.keyWatchers.has(idKey(e.id)) || this.keyWatchers.has(refKey(e.id)) || e.tags.some((t) => t[0] === 'e' && t[1] && this.keyWatchers.has(refKey(t[1])));
    let gone = 0;
    for (const e of this.events.values()) {
      if (extra <= 0) break;
      if (!PASSING.has(e.kind) || watched(e) || keep(e)) continue;
      this.events.delete(e.id);
      this.relays.delete(e.id);
      for (const k of indexKeys(e)) {
        const s = this.index.get(k);
        s?.delete(e.id);
        if (s && !s.size) this.index.delete(k);
      }
      extra--;
      gone++;
    }
    return gone;
  }

  private applyDelete(del: NostrEvent) {
    for (const [name, value] of del.tags) {
      if (name === 'e' && value) {
        // Remember the request: the target may arrive later. Only its own author can delete it.
        let s = this.deleted.get(value);
        if (!s) this.deleted.set(value, (s = new Set()));
        s.add(del.pubkey);
        // Someone may be waiting for it.
        this.dirtyKeys.add(idKey(value));
        if (this.events.get(value)?.pubkey === del.pubkey) this.remove(value);
      } else if (name === 'a' && value) {
        const [kind, pubkey, ...d] = value.split(':');
        if (pubkey !== del.pubkey) continue;
        const e = this.latest.get(replaceKey(Number(kind), pubkey, d.join(':')));
        if (e && e.created_at <= del.created_at) this.remove(e.id);
      }
    }
  }

  /** Newest first. Honours limit, since and until. */
  query(filter: Filter): NostrEvent[] {
    let pool: Iterable<NostrEvent>;
    const lookup = (ids: Iterable<string>) => [...ids].flatMap((id) => this.events.get(id) ?? []);
    if (filter.ids) pool = lookup(filter.ids);
    else {
      const candidates: Set<string>[][] = [];
      const by = (prefix: string, values: (string | number)[]) =>
        candidates.push(values.flatMap((v) => this.index.get(`${prefix}:${v}`) ?? []));
      for (const [k, v] of Object.entries(filter)) if (k.startsWith('#') && k.length === 2 && Array.isArray(v)) by(k.slice(1), v as string[]);
      if (filter.authors) by('author', filter.authors);
      if (filter.kinds) by('kind', filter.kinds);
      const total = (sets: Set<string>[]) => sets.reduce((s, x) => s + x.size, 0);
      candidates.sort((a, b) => total(a) - total(b));
      const best = candidates[0];
      pool = best ? lookup(new Set(best.flatMap((s) => [...s]))) : this.events.values();
    }
    const out: NostrEvent[] = [];
    const match = matcher(filter);
    for (const e of pool) if (match(e)) out.push(e);
    out.sort(byNewest);
    return filter.limit === undefined ? out : out.slice(0, filter.limit);
  }

  /** Batched per task. Use for lists; prefer watchKey for single things. */
  watch(filters: Filter[], cb: (c: Change) => void): () => void {
    const tests = filters.map(matcher);
    const w = { match: (e: NostrEvent) => tests.some((t) => t(e)), cb, added: [], removed: [] };
    this.filterWatchers.add(w);
    return () => this.filterWatchers.delete(w);
  }
  watchKey(key: Key, cb: () => void): () => void {
    let s = this.keyWatchers.get(key);
    if (!s) this.keyWatchers.set(key, (s = new Set()));
    s.add(cb);
    return () => {
      s.delete(cb);
      if (!s.size && this.keyWatchers.get(key) === s) this.keyWatchers.delete(key);
    };
  }

  private schedule() {
    if (this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => this.flush());
  }
  /** Deliver pending notifications now. Called automatically. */
  flush() {
    this.scheduled = false;
    const keys = [...this.dirtyKeys];
    this.dirtyKeys.clear();
    for (const k of keys) for (const cb of [...(this.keyWatchers.get(k) ?? [])]) cb();
    for (const w of [...this.filterWatchers]) {
      if (!w.added.length && !w.removed.length) continue;
      const c = { added: w.added, removed: w.removed };
      w.added = [];
      w.removed = [];
      w.cb(c);
    }
  }
}

/** Single-letter tags are indexed as `<letter>:<value>`; author and kind use their full names. */
function indexKeys(e: NostrEvent): Set<Key> {
  const keys = new Set<Key>([`author:${e.pubkey}`, `kind:${e.kind}`]);
  // Contact and mute lists have thousands of tags nobody looks up in memory.
  if (e.kind === Kind.Contacts || e.kind === Kind.Mutes) return keys;
  for (const t of e.tags) if (t[0]?.length === 1 && t[1]) keys.add(`${t[0]}:${t[1]}`);
  return keys;
}
