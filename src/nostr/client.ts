import { createStore } from '../lib/store.ts';
import { Verifier } from './crypto/index.ts';
import { Database } from './db.ts';
import { EventStore, idKey, refKey, replaceKey } from './event-store.ts';
import { Pool } from './pool.ts';
import { PublishQueue } from './publish-queue.ts';
import type { RelayOptions } from './relay.ts';
import { Router } from './routing.ts';
import { Session } from './session.ts';
import { Timeline, type TimelineOptions } from './timeline.ts';
import { Actions } from './actions.ts';
import type { Filter, NostrEvent } from './types.ts';
import { isAddressable, isEventShape, isReplaceable, Kind, tagValue } from './types.ts';

export interface ClientConfig {
  relays: string[];
  indexers: string[];
  allowLocal?: boolean;
  /** Prefix for database names and storage keys. */
  storage: string;
  relayOptions?: RelayOptions;
  retryDelay?: number;
}

export interface FetchOptions {
  /** Ask exactly these relays instead of routing. */
  relays?: string[];
  /** Extra places to look, from nevent or tag hints. */
  hints?: string[];
}
export interface FetchResult {
  /** Relays that really answered, as opposed to timing out. */
  answered: string[];
  /** What each relay returned, for paging. */
  pages: Map<string, { count: number; oldest: number }>;
}

/** Gathers keys for a moment, then handles them together. */
class Batch {
  private keys = new Set<string>();
  private timer?: ReturnType<typeof setTimeout>;
  constructor(
    private readonly run: (keys: string[]) => Promise<void>,
    private readonly size: number,
    private readonly delay = 24,
  ) {}
  add(key: string) {
    this.keys.add(key);
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      const all = [...this.keys];
      this.keys.clear();
      for (let i = 0; i < all.length; i += this.size) void this.run(all.slice(i, i + this.size)).catch(() => undefined);
    }, this.delay);
  }
  clear() {
    clearTimeout(this.timer);
    this.keys.clear();
  }
}

export interface NoteStats {
  replies: number;
  reposts: number;
  likes: number;
  liked: boolean;
  reposted: boolean;
}
const NO_STATS: NoteStats = { replies: 0, reposts: 0, likes: 0, liked: false, reposted: false };

/** Everything the app knows about nostr, wired together. The UI talks to this through hooks.ts and actions.ts. */
export class NostrClient {
  readonly store = new EventStore();
  readonly db: Database;
  readonly pool: Pool;
  readonly router: Router;
  readonly queue: PublishQueue;
  readonly session: Session;
  readonly actions: Actions;
  /** Ids written on this device in this session. Timelines show them at once. */
  readonly local = new Set<string>();
  /** Ids that were on disk from an earlier visit, as opposed to fetched in this one. */
  readonly fromDisk = new Set<string>();
  private finished = new Set<string>();
  /** Account whose own lists (contacts, mutes, relays) are known. Until it matches, "follows nobody" means "not loaded yet". */
  readonly listsReadyFor = createStore<string | null>(null);

  private verifier = new Verifier();
  private checking = new Map<string, Promise<boolean>>();
  private asked = new Map<string, number>();
  /** Relay lists being fetched right now. */
  private listing = new Map<string, Promise<void>>();
  private timelines = new Map<string, Timeline>();
  private people: Batch;
  private events: Batch;
  private stats: Batch;
  private hintsFor = new Map<string, string[]>();

  constructor(readonly config: ClientConfig) {
    this.db = new Database(`${config.storage}-data`);
    this.session = new Session(`${config.storage}:session`);
    this.pool = new Pool({
      ...config.relayOptions,
      allowLocal: config.allowLocal,
      auth: async (_url, t) => (this.session.account ? (await this.session.signer()).signEvent(t) : null),
    });
    this.router = new Router(this.store, {
      defaults: config.relays,
      indexers: config.indexers,
      normalize: this.pool.normalize,
      health: (u) => this.pool.health(u),
    });
    this.queue = new PublishQueue(this.pool, this.db, undefined, config.retryDelay);
    this.actions = new Actions(this);
    this.store.onchange = (added, removed) => {
      if (added) this.db.save(added, this.session.state.get().accounts.some((a) => a.pubkey === added.pubkey));
      if (removed) this.db.forget(removed);
    };
    this.people = new Batch((k) => this.loadPeople(k), 150);
    this.events = new Batch((k) => this.loadEvents(k), 60);
    this.stats = new Batch((k) => this.loadStats(k), 40, 60);
  }

  /** Paints from disk first; resolves when cached data is in memory. Network work starts after. */
  async start(): Promise<void> {
    await this.session.recover();
    await this.openAccount();
    let last = this.session.pubkey;
    this.session.state.subscribe(() => {
      if (this.session.pubkey !== last) void this.openAccount();
      last = this.session.pubkey;
    });
    void this.queue.restore();
    setTimeout(() => void this.db.prune(), 20000);
  }
  /** Own lists: from disk, then the latest from relays. Runs on start and whenever the account changes. */
  private async openAccount(): Promise<void> {
    const me = this.session.pubkey;
    if (!me) return;
    const kinds = [Kind.Profile, Kind.Contacts, Kind.Mutes, Kind.RelayList, Kind.DmRelays, Kind.MediaServers];
    await this.loadCached({ kinds, authors: [me] });
    const ready = () => {
      if (this.session.pubkey === me) this.listsReadyFor.set(me);
    };
    if (this.session.account?.fresh) return ready();
    if (this.store.replaceable(Kind.Contacts, me)) ready();
    void this.fetch(
      [{ kinds, authors: [me] }],
      { relays: [...new Set([...this.router.indexers, ...this.router.defaults, ...(this.router.writeRelays(me) ?? []).slice(0, 4)])] },
    ).then(ready);
  }

  /** The only way network events get into the store: shape, signature, then add. Resolves true if usable. */
  ingest(e: NostrEvent, url?: string): Promise<boolean> {
    if (this.store.has(e.id)) {
      if (url) this.store.markSeen(e.id, url);
      return Promise.resolve(true);
    }
    if (isReplaceable(e.kind) || isAddressable(e.kind)) {
      const cur = this.store.replaceable(e.kind, e.pubkey, isAddressable(e.kind) ? (tagValue(e, 'd') ?? '') : '');
      if (cur && cur.created_at > e.created_at) return Promise.resolve(true);
    }
    let p = this.checking.get(e.id);
    if (!p) {
      p = this.verifier.check(e).then((ok) => {
        this.checking.delete(e.id);
        if (ok) this.store.add(e);
        if (ok && (e.kind === Kind.Repost || e.kind === Kind.GenericRepost) && e.content) this.ingestEmbedded(e);
        return ok;
      });
      this.checking.set(e.id, p);
    }
    return p.then((ok) => {
      if (ok && url) this.store.markSeen(e.id, url);
      return ok;
    });
  }
  private ingestEmbedded(repost: NostrEvent) {
    try {
      const inner: unknown = JSON.parse(repost.content);
      if (isEventShape(inner) && inner.id === tagValue(repost, 'e')) void this.ingest(inner);
    } catch {
      // The original is fetched by id instead.
    }
  }

  /** One-shot query. Results land in the store; the promise resolves when all relays have answered. */
  fetch(filters: Filter[], opts: FetchOptions = {}): Promise<FetchResult> {
    return new Promise((resolve) => {
      const jobs: Promise<unknown>[] = [];
      const answered: string[] = [];
      const pages: FetchResult['pages'] = new Map();
      const sub = this.pool.subscribe(this.requests(filters, opts), {
        onevent: (e, url) => {
          const p = pages.get(url) ?? { count: 0, oldest: Infinity };
          pages.set(url, { count: p.count + 1, oldest: Math.min(p.oldest, e.created_at) });
          jobs.push(this.ingest(e, url));
        },
        oneose: (url, ok) => {
          if (ok) answered.push(url);
        },
        ondone: () => {
          queueMicrotask(() => sub.close());
          void Promise.all(jobs).then(() => {
            this.store.flush();
            resolve({ answered, pages });
          });
        },
      });
    });
  }

  /** Keeps filters open. `onready` fires after the stored events of every relay are in. */
  live(filters: Filter[], opts: FetchOptions & { onready?: (r: FetchResult) => void } = {}): () => void {
    const jobs: Promise<unknown>[] = [];
    const answered: string[] = [];
    const pages: FetchResult['pages'] = new Map();
    let ready = false;
    const sub = this.pool.subscribe(this.requests(filters, opts), {
      onevent: (e, url) => {
        const job = this.ingest(e, url);
        if (ready) return;
        const p = pages.get(url) ?? { count: 0, oldest: Infinity };
        pages.set(url, { count: p.count + 1, oldest: Math.min(p.oldest, e.created_at) });
        jobs.push(job);
      },
      oneose: (url, ok) => {
        if (ok) answered.push(url);
      },
      ondone: () => {
        ready = true;
        void Promise.all(jobs).then(() => {
          this.store.flush();
          opts.onready?.({ answered, pages });
        });
      },
    });
    return () => sub.close();
  }
  private requests(filters: Filter[], opts: FetchOptions) {
    return opts.relays ? opts.relays.map((url) => ({ url, filters })) : this.router.requests(filters, opts.hints);
  }

  /** Disk to memory. Resolves with how many events were found. */
  async loadCached(filter: Filter): Promise<number> {
    const cached = await this.db.load(filter, { once: true });
    for (const e of cached) if (this.store.add(e, { persist: false })) this.fromDisk.add(e.id);
    this.store.flush();
    return cached.length;
  }

  // Lazy loaders. Calling these repeatedly is cheap; hooks do it on mount.

  private due(key: string, ttlMs: number) {
    const last = this.asked.get(key);
    if (last && Date.now() - last < ttlMs) return false;
    this.asked.set(key, Date.now());
    return true;
  }
  /** Profile, relay list and private inbox list of a person. */
  needPerson(pubkey: string) {
    if (this.due(`p:${pubkey}`, 30 * 60000)) this.people.add(pubkey);
  }
  needEvent(id: string, hints: string[] = [], author?: string) {
    if (this.store.has(id) || !this.due(`e:${id}`, 15000)) return;
    const all = [...hints, ...((author && this.router.writeRelays(author)) || []).slice(0, 2)];
    if (all.length) this.hintsFor.set(id, all);
    this.events.add(id);
  }
  needStats(id: string) {
    if (this.due(`s:${id}`, 60000)) this.stats.add(id);
  }

  private async loadPeople(pubkeys: string[]) {
    const kinds = [Kind.Profile, Kind.RelayList, Kind.DmRelays];
    for (let i = 0; i < pubkeys.length; i += 40) await this.loadCached({ kinds, authors: pubkeys.slice(i, i + 40) });
    const relays = [...new Set([...this.router.indexers, ...this.router.defaults])];
    await this.fetch([{ kinds, authors: pubkeys }], { relays });
    const missing = pubkeys.filter((p) => !this.store.replaceable(Kind.Profile, p) && this.router.writeRelays(p));
    if (missing.length) await this.fetch([{ kinds: [Kind.Profile], authors: missing }]);
  }
  /** Makes sure relay lists are known before routing a big author query. Gives up quietly after a moment. */
  async ensureRelayLists(pubkeys: string[]): Promise<boolean> {
    const unknown = () => pubkeys.filter((p) => !this.store.replaceable(Kind.RelayList, p));
    for (let m = unknown(), i = 0; i < m.length; i += 40) await this.loadCached({ kinds: [Kind.RelayList], authors: m.slice(i, i + 40) });
    // Someone else may be asking already; their answer counts too.
    const underway = [...new Set(unknown().flatMap((p) => this.listing.get(p) ?? []))];
    const missing = unknown().filter((p) => this.due(`l:${p}`, 30 * 60000));
    if (!missing.length) return (await Promise.all(underway)).length > 0;
    const relays = [...new Set([...this.router.indexers, ...this.router.defaults])];
    const job = (async () => {
      for (let i = 0; i < missing.length; i += 300)
        await this.fetch([{ kinds: [Kind.RelayList, Kind.Profile], authors: missing.slice(i, i + 300) }], { relays });
    })().finally(() => missing.forEach((p) => this.listing.delete(p)));
    missing.forEach((p) => this.listing.set(p, job));
    await Promise.all([job, ...underway]);
    return true;
  }
  private async loadEvents(ids: string[]) {
    await this.loadCached({ ids });
    const missing = ids.filter((id) => !this.store.has(id));
    if (!missing.length) return;
    const hints = missing.flatMap((id) => {
      const h = this.hintsFor.get(id) ?? [];
      this.hintsFor.delete(id);
      return h;
    });
    const relays = [...new Set([...this.router.defaults, ...hints.flatMap((h) => this.pool.normalize(h) ?? []).slice(0, 8)])];
    await this.fetch([{ ids: missing }], { relays });
  }
  private async loadStats(ids: string[]) {
    const kinds = [Kind.Note, Kind.Repost, Kind.Reaction, Kind.GenericRepost];
    await this.loadCached({ kinds, '#e': ids });
    // Replies and likes are delivered to the author's inbox relays.
    const byRelay = new Map<string, Set<string>>(this.router.defaults.map((u) => [u, new Set(ids)]));
    for (const id of ids) {
      const author = this.store.get(id)?.pubkey;
      for (const u of ((author && this.router.inbox(author)) || []).slice(0, 2)) {
        if (!byRelay.has(u) && byRelay.size >= 10) continue;
        byRelay.set(u, (byRelay.get(u) ?? new Set()).add(id));
      }
    }
    await Promise.all([...byRelay].map(([url, s]) => this.fetch([{ kinds, '#e': [...s], limit: 1000 }], { relays: [url] })));
  }

  private statsCache = new Map<string, { me: string | null; value: NoteStats }>();
  /** Cached until something referring to the note changes; safe as a React snapshot. */
  noteStats(id: string): NoteStats {
    const me = this.session.pubkey;
    const hit = this.statsCache.get(id);
    if (hit && hit.me === me) return hit.value;
    const replies = new Set<string>();
    const likes = new Set<string>();
    const reposts = new Set<string>();
    for (const e of this.store.query({ '#e': [id] })) {
      if (e.kind === Kind.Note) {
        const marked = e.tags.find((t) => t[0] === 'e' && t[1] === id);
        if (marked?.[3] !== 'mention') replies.add(e.id);
      } else if (e.kind === Kind.Reaction && e.content !== '-') {
        // The reacted-to note is the last e tag (NIP-25).
        if (e.tags.filter((t) => t[0] === 'e').at(-1)?.[1] === id) likes.add(e.pubkey);
      } else if (e.kind === Kind.Repost || e.kind === Kind.GenericRepost) reposts.add(e.pubkey);
    }
    const o = this.actions.overlay.get();
    const flip = (set: Set<string>, want: boolean | undefined) => {
      if (!me || want === undefined) return;
      if (want) set.add(me);
      else set.delete(me);
    };
    flip(likes, o[`like:${id}`]);
    flip(reposts, o[`repost:${id}`]);
    const next = { replies: replies.size, likes: likes.size, reposts: reposts.size, liked: !!me && likes.has(me), reposted: !!me && reposts.has(me) };
    const empty = !next.replies && !next.likes && !next.reposts;
    const value = empty ? NO_STATS : next;
    this.statsCache.set(id, { me, value });
    return value;
  }
  watchStats(id: string, cb: () => void): () => void {
    const changed = () => {
      this.statsCache.delete(id);
      cb();
    };
    this.statsCache.delete(id);
    const a = this.store.watchKey(refKey(id), changed);
    const b = this.actions.overlay.subscribe(changed);
    const c = this.session.state.subscribe(changed);
    return () => {
      a();
      b();
      c();
    };
  }
  watchReplaceable = (kind: number, pubkey: string, cb: () => void, d = '') => this.store.watchKey(replaceKey(kind, pubkey, d), cb);
  watchEvent = (id: string, cb: () => void) => this.store.watchKey(idKey(id), cb);

  /** Shared by key, so a tab keeps its list and position data while other screens come and go. */
  timeline(key: string, options: TimelineOptions): Timeline {
    let t = this.timelines.get(key);
    if (!t) {
      t = new Timeline(this, { ...options, known: this.finished.has(key) }, () => {
        if (this.timelines.get(key) !== t) return;
        this.timelines.delete(key);
        if (t?.state.get().status === 'ready') this.finished.add(key);
      });
      this.timelines.set(key, t);
    } else t.update(options);
    return t;
  }

  async destroy(): Promise<void> {
    for (const t of this.timelines.values()) t.stop();
    for (const b of [this.people, this.events, this.stats]) b.clear();
    this.queue.stop();
    this.pool.destroy();
    await this.db.close();
  }
}
