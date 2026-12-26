import { createStore } from '../lib/store.ts';
import { Database } from './db.ts';
import { EventStore, idKey, refKey, replaceKey } from './event-store.ts';
import { Pool } from './pool.ts';
import { PublishQueue } from './publish-queue.ts';
import type { RelayOptions, Replay } from './relay.ts';
import { Router } from './routing.ts';
import { Session } from './session.ts';
import { Timeline, type TimelineOptions } from './timeline.ts';
import { Actions } from './actions.ts';
import { readReaction, type Reaction } from './reactions.ts';
import type { Filter, NostrEvent } from './types.ts';
import { isAddressable, isEventShape, isReplaceable, Kind, reactionTarget, sameEvent, tagValue } from './types.ts';
import { crypt, Verifier } from './crypto/index.ts';
import { Addresses } from './addresses.ts';
import { OwnLists } from './own-lists.ts';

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
  /** Once half of the relays have answered, wait only this much longer for the others, in ms. */
  patience?: number;
}
/** Call it to close. */
export interface Live {
  (): void;
  /** No relay that has answered is cut off right now. */
  standing(): boolean;
}
export interface FetchResult {
  /** Relays that really answered, as opposed to timing out. */
  answered: string[];
  /** What each relay returned, for paging. */
  pages: Map<string, { count: number; oldest: number }>;
  /** The genuine ones, whether or not they were news. */
  events: { event: NostrEvent; url: string }[];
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
  /** Reactions other than a plain heart, most frequent first. They count as likes too. */
  emoji: readonly (Reaction & { count: number })[];
  /** What the signed-in person reacted with, when it is not a heart. */
  mine?: Reaction;
}
/** Profiles hardly change: one that was looked up this recently is taken from disk. */
const PEOPLE_FRESH = 6 * 3600;
/** Events kept in memory. */
const MEMORY = 5000;
const STATS_PAGE = 500;
const settle = (p: Promise<unknown>, ms: number) => Promise.race([p, new Promise((r) => setTimeout(r, ms))]);
const NO_STATS: NoteStats = { replies: 0, reposts: 0, likes: 0, liked: false, reposted: false, emoji: [] };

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
  readonly own: OwnLists;
  readonly addresses: Addresses;

  private verifier = new Verifier();
  /** Signature checks under way, by id. */
  private checking = new Map<string, { event: NostrEvent; ok: Promise<boolean> }[]>();
  private asked = new Map<string, number>();
  /** Relay lists being fetched right now. */
  private listing = new Map<string, Promise<void>>();
  private timelines = new Map<string, Timeline>();
  private profiles: Batch;
  private events: Batch;
  private stats: Batch;
  private hintsFor = new Map<string, string[]>();
  /** When someone's profile was last looked up, in seconds. Kept between visits. */
  private checked = new Map<string, number>();
  private memoTimer?: ReturnType<typeof setTimeout>;

  constructor(readonly config: ClientConfig) {
    this.db = new Database(`${config.storage}-data`);
    this.session = new Session(`${config.storage}:session`);
    this.pool = new Pool({
      ...config.relayOptions,
      allowLocal: config.allowLocal,
      auth: async (url, t) => (this.session.account && this.trusts(url) ? (await this.session.signer()).signEvent(t) : null),
      // Something the previous account wrote can still be on its way after a switch.
      mayAuth: (e) => e.kind === Kind.GiftWrap || e.pubkey === this.session.pubkey,
      hideSender: (e) => e.kind === Kind.GiftWrap && tagValue(e, 'p') !== this.session.pubkey,
      maskedAuth: (_url, t) => crypt.signOnce(t),
    });
    this.pool.onbad = () => this.remember();
    let who = this.session.pubkey;
    let here = new Set(this.session.state.get().accounts.map((a) => a.pubkey));
    this.session.state.subscribe(() => {
      // Also when it happened in another tab.
      const now = new Set(this.session.state.get().accounts.map((a) => a.pubkey));
      for (const p of here) if (!now.has(p)) void this.db.forgetAccount(p);
      for (const p of now) if (!here.has(p)) this.db.welcome(p);
      here = now;
      if (this.session.pubkey === who) return;
      who = this.session.pubkey;
      this.pool.signOut();
    });
    this.router = new Router(this.store, {
      defaults: config.relays,
      indexers: config.indexers,
      normalize: this.pool.normalize,
      health: (u) => this.pool.health(u),
      isOpen: (u) => this.pool.isOpen(u),
      spare: () => this.pool.spare(),
    });
    this.queue = new PublishQueue(this.pool, this.db, undefined, config.retryDelay);
    this.queue.onaccepted = (e, url) => this.store.markSeen(e.id, url);
    this.own = new OwnLists(this);
    this.addresses = new Addresses(this.db);
    this.actions = new Actions(this);
    this.store.onchange = (added, removed) => {
      if (added) this.db.save(added, this.session.state.get().accounts.some((a) => a.pubkey === added.pubkey));
      if (removed) this.db.forget(removed);
    };
    this.profiles = new Batch((k) => this.loadPeople(k), 150);
    this.events = new Batch((k) => this.loadEvents(k), 60);
    this.stats = new Batch((k) => this.loadStats(k), 40, 60);
  }

  /**
   * Signing in tells a relay who is there. Addresses from other people's notes and lists must not get to know that,
   * so it is only done where the person reads, writes or gets their messages, and at the relays of the app itself.
   */
  private trusts(url: string): boolean {
    const { router, session } = this;
    const list = session.pubkey ? router.list(session.pubkey) : null;
    const chosen = [...router.defaults, ...router.indexers, ...(list?.read ?? []), ...(list?.write ?? []), ...((session.pubkey && router.dmInbox(session.pubkey)) || [])];
    return chosen.includes(url);
  }

  /** Paints from disk first; resolves when cached data is in memory. Network work starts after. */
  async start(): Promise<void> {
    const recalled = this.recall();
    await this.session.recover();
    // What was deleted stays deleted, also where a relay did not listen. Before anything is fetched.
    const mine = this.session.state.get().accounts.map((a) => a.pubkey);
    if (mine.length) await this.loadCached({ kinds: [Kind.Delete], authors: mine, limit: 5000 });
    let last = this.session.pubkey;
    this.session.state.subscribe(() => {
      if (this.session.pubkey !== last) void this.own.open();
      last = this.session.pubkey;
    });
    await recalled;
    await this.own.open();
    void this.queue.restore();
    setTimeout(() => void this.tidy(), 20000);
    this.tidyTimer = setInterval(() => void this.tidy(), 5 * 60000);
  }
  private tidyTimer?: ReturnType<typeof setInterval>;
  /** Hours of scrolling must not fill up the memory or the disk. */
  async tidy(max = MEMORY): Promise<void> {
    await this.db.flush();
    await this.db.prune();
    const mine = new Set(this.session.state.get().accounts.map((a) => a.pubkey));
    const used = new Set([...this.timelines.values()].flatMap((t) => [...t.ids()]));
    const gone = this.store.trim(max, (e) => mine.has(e.pubkey) || used.has(e.id) || this.local.has(e.id) || e.tags.some((t) => t[0] === 'p' && mine.has(t[1] ?? '')));
    if (!gone) return;
    // Counts have to be put together again, and notes read from disk again.
    this.statsAt.clear();
    this.statsCache.clear();
    this.db.forgetReads();
    for (const [key] of this.asked) if (!/^[pfl]:/.test(key)) this.asked.delete(key);
    for (const id of this.fromDisk) if (!this.store.has(id)) this.fromDisk.delete(id);
  }
  /** What was learned about relays and people on earlier visits, so that it is not found out again. */
  private async recall() {
    const [bad, checked] = await Promise.all([this.db.get<[string, number][]>('relays-bad'), this.db.get<[string, number][]>('people-checked')]);
    for (const [u, at] of bad ?? []) if (!this.pool.bad.has(u)) this.pool.bad.set(u, at);
    for (const [p, at] of checked ?? []) if (!this.checked.has(p)) this.checked.set(p, at);
  }
  private remember() {
    this.memoTimer ??= setTimeout(() => {
      this.memoTimer = undefined;
      const latest = (m: Map<string, number>, n: number) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n);
      void this.db.set('relays-bad', latest(this.pool.bad, 200));
      void this.db.set('people-checked', latest(this.checked, 5000));
    }, 3000);
  }
  /** Resolves when everything received so far is in the store. */
  async settled(): Promise<void> {
    await Promise.all([...this.checking.values()].flat().map((c) => c.ok));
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
    // Copies share one check, but only real copies: a forgery under the same id must not speak for the original.
    const underway = this.checking.get(e.id) ?? [];
    let p = underway.find((c) => sameEvent(c.event, e))?.ok;
    if (!p) {
      p = this.verifier.check(e).then((ok) => {
        const rest = (this.checking.get(e.id) ?? []).filter((c) => c.event !== e);
        if (rest.length) this.checking.set(e.id, rest);
        else this.checking.delete(e.id);
        if (ok) this.store.add(e);
        if (ok && (e.kind === Kind.Repost || e.kind === Kind.GenericRepost) && e.content) this.ingestEmbedded(e);
        return ok;
      });
      this.checking.set(e.id, [...underway, { event: e, ok: p }]);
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
      const events: FetchResult['events'] = [];
      const requests = this.requests(filters, opts);
      let over = false;
      let hurry: ReturnType<typeof setTimeout> | undefined;
      const finish = () => {
        if (over) return;
        over = true;
        clearTimeout(hurry);
        queueMicrotask(() => sub.close());
        void Promise.all(jobs).then(() => {
          this.store.flush();
          resolve({ answered, pages, events });
        });
      };
      const sub = this.pool.subscribe(requests, {
        onevent: (e, url) => {
          if (over) return;
          const p = pages.get(url) ?? { count: 0, oldest: Infinity };
          pages.set(url, { count: p.count + 1, oldest: Math.min(p.oldest, e.created_at) });
          jobs.push(this.ingest(e, url).then((ok) => ok && events.push({ event: this.store.get(e.id) ?? e, url })));
        },
        oneose: (url, ok) => {
          if (ok && !over) answered.push(url);
          if (opts.patience !== undefined && answered.length * 2 >= requests.length) hurry ??= setTimeout(finish, opts.patience);
        },
        ondone: finish,
      });
    });
  }

  /**
   * Keeps filters open. `onready` fires after the stored events of every relay are in, `onagain` as soon as one has
   * answered again after a reconnect, or for the first time after that. Its events may still be waiting for their check.
   */
  live(filters: Filter[], opts: FetchOptions & { onready?: (r: FetchResult) => void; onagain?: (url: string, replay: Replay) => void } = {}): Live {
    const jobs: Promise<unknown>[] = [];
    const answered: string[] = [];
    const pages: FetchResult['pages'] = new Map();
    const events: FetchResult['events'] = [];
    let ready = false;
    const sub = this.pool.subscribe(this.requests(filters, opts), {
      onevent: (e, url) => {
        const job = this.ingest(e, url);
        if (ready) return;
        const p = pages.get(url) ?? { count: 0, oldest: Infinity };
        pages.set(url, { count: p.count + 1, oldest: Math.min(p.oldest, e.created_at) });
        jobs.push(job.then((ok) => ok && events.push({ event: this.store.get(e.id) ?? e, url })));
      },
      oneose: (url, ok) => {
        if (ok) answered.push(url);
      },
      onagain: (url, replay) => {
        if (!answered.includes(url)) answered.push(url);
        opts.onagain?.(url, replay);
      },
      ondone: () => {
        ready = true;
        void Promise.all(jobs).then(() => {
          this.store.flush();
          opts.onready?.({ answered, pages, events });
        });
      },
    });
    return Object.assign(() => sub.close(), { standing: () => sub.standing(answered) });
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
  /** Profile, relay list and private inbox list of a person. `fresh` asks relays even if there is a recent copy. */
  needPerson(pubkey: string, fresh = false) {
    if (fresh && this.due(`f:${pubkey}`, 60000)) {
      this.checked.delete(pubkey);
      this.profiles.add(pubkey);
    } else if (this.due(`p:${pubkey}`, 30 * 60000)) this.profiles.add(pubkey);
  }
  /** Same for many at once, for those who want to wait for the answer. */
  async people(pubkeys: string[]): Promise<void> {
    const jobs: Promise<void>[] = [];
    for (let i = 0; i < pubkeys.length; i += 150) jobs.push(this.loadPeople(pubkeys.slice(i, i + 150)));
    await Promise.all(jobs);
  }
  /** Who these people follow. The lists are big, so one relay each and not again for a day. */
  async contactLists(pubkeys: string[]): Promise<void> {
    const now = Math.floor(Date.now() / 1000);
    await this.loadCached({ kinds: [Kind.Contacts], authors: pubkeys.slice(0, 40) });
    if (pubkeys.length > 40) await this.loadCached({ kinds: [Kind.Contacts], authors: pubkeys.slice(40) });
    const missing = () => pubkeys.filter((p) => now - (this.checked.get(`c:${p}`) ?? 0) > (this.store.replaceable(Kind.Contacts, p) ? 86400 : 600));
    const { indexers, defaults } = this.router;
    for (const relays of [indexers, this.best(defaults, 1)]) {
      const ask = missing();
      if (!ask.length || !relays.length) continue;
      const have = new Map(ask.map((p) => [p, this.store.replaceable(Kind.Contacts, p)]));
      const answered = await this.quick([{ kinds: [Kind.Contacts], authors: ask }], relays, 6000);
      for (const p of ask) {
        const list = this.store.replaceable(Kind.Contacts, p);
        // A slow relay may have sent some of them by now. Those are not worth asking for twice.
        if (list && (answered || list !== have.get(p))) this.checked.set(`c:${p}`, now);
      }
    }
    for (const p of pubkeys) if (!this.checked.has(`c:${p}`)) this.checked.set(`c:${p}`, now);
    this.remember();
  }
  needEvent(id: string, hints: string[] = [], author?: string) {
    if (this.store.has(id) || !this.due(`e:${id}`, 60000)) return;
    const all = [...hints, ...((author && this.router.writeRelays(author)) || []).slice(0, 2)];
    if (all.length) this.hintsFor.set(id, all);
    this.events.add(id);
  }
  /** The latest version of something with an address (NIP-01), such as an article. */
  needAddress(a: { kind: number; pubkey: string; identifier: string; relays?: string[] }) {
    if (!this.due(`a:${a.kind}:${a.pubkey}:${a.identifier}`, 10 * 60000)) return;
    const filter = { kinds: [a.kind], authors: [a.pubkey], '#d': [a.identifier] };
    const have = () => this.store.replaceable(a.kind, a.pubkey, a.identifier);
    void (async () => {
      await this.loadCached(filter);
      if (have()) return;
      const near = this.best(this.router.defaults, 3);
      await this.quick([filter], near);
      const far = have() ? [] : this.router.worthwhile([...(a.relays ?? []), ...(this.router.writeRelays(a.pubkey) ?? [])].filter((u) => !near.includes(u)), 2);
      if (far.length) await this.fetch([filter], { relays: far });
    })();
  }
  needStats(id: string) {
    if (this.due(`s:${id}`, 60000)) this.stats.add(id);
  }

  private async loadPeople(pubkeys: string[]) {
    const kinds = [Kind.Profile, Kind.RelayList, Kind.DmRelays];
    for (let i = 0; i < pubkeys.length; i += 40) await this.loadCached({ kinds, authors: pubkeys.slice(i, i + 40) });
    const now = Math.floor(Date.now() / 1000);
    const has = (p: string) => !!this.store.replaceable(Kind.Profile, p);
    const ask = pubkeys.filter((p) => now - (this.checked.get(p) ?? 0) > (has(p) ? PEOPLE_FRESH : 600));
    if (!ask.length) return;
    const { indexers, defaults } = this.router;
    // A few people: also ask a general relay, in case the indexer is behind. Many: only about those it does not know.
    const first = [...new Set([...indexers, ...(ask.length <= 10 || !indexers.length ? this.best(defaults, indexers.length ? 1 : 3) : [])])];
    const r = await this.quick([{ kinds, authors: ask }], first);
    const rest = defaults.filter((u) => !first.includes(u));
    let missing = ask.filter((p) => !has(p));
    if (missing.length && rest.length) await this.fetch([{ kinds, authors: missing }], { relays: rest });
    missing = missing.filter((p) => !has(p) && this.router.writeRelays(p));
    if (missing.length) await this.fetch([{ kinds: [Kind.Profile], authors: missing }]);
    if (!r && ask.some((p) => !has(p))) return;
    for (const p of ask) this.checked.set(p, now);
    this.remember();
  }
  private best = (urls: string[], n: number) => [...urls].sort((a, b) => this.pool.health(b) - this.pool.health(a)).slice(0, n);
  /** Asks, but does not wait long for a slow relay: whatever it still sends counts later. True when all of them were in time. */
  private async quick(filters: Filter[], relays: string[], ms = 1500): Promise<boolean> {
    let done = false;
    await settle(this.fetch(filters, { relays }).then((r) => (done = r.answered.length > 0)), ms);
    return done;
  }
  /** Makes sure relay lists are known before routing a big author query. Gives up quietly after a moment. */
  async ensureRelayLists(pubkeys: string[]): Promise<boolean> {
    const unknown = () => pubkeys.filter((p) => !this.store.replaceable(Kind.RelayList, p));
    for (let m = unknown(), i = 0; i < m.length; i += 40) await this.loadCached({ kinds: [Kind.RelayList], authors: m.slice(i, i + 40) });
    // Someone else may be asking already; their answer counts too.
    const underway = [...new Set(unknown().flatMap((p) => this.listing.get(p) ?? []))];
    const now = Math.floor(Date.now() / 1000);
    // Quite a few people have none. That was found out before.
    const missing = unknown().filter((p) => now - (this.checked.get(`l:${p}`) ?? 0) > PEOPLE_FRESH && this.due(`l:${p}`, 30 * 60000));
    if (!missing.length) return (await Promise.all(underway)).length > 0;
    const { indexers, defaults } = this.router;
    const job = (async () => {
      for (let i = 0; i < missing.length; i += 300) {
        const some = missing.slice(i, i + 300);
        if (indexers.length) await this.quick([{ kinds: [Kind.RelayList], authors: some }], indexers);
        const rest = some.filter((p) => !this.store.replaceable(Kind.RelayList, p));
        const relays = indexers.length ? defaults.filter((u) => !indexers.includes(u)) : defaults;
        if (rest.length && relays.length && (await this.quick([{ kinds: [Kind.RelayList], authors: rest }], relays, 3000)))
          for (const p of rest) if (!this.store.replaceable(Kind.RelayList, p)) this.checked.set(`l:${p}`, now);
      }
      this.remember();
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
    // The relays we talk to anyway first. New connections only for what they do not have.
    const near = [...new Set([...this.router.defaults, ...hints.flatMap((h) => this.pool.normalize(h) ?? []).filter(this.pool.isOpen).slice(0, 5)])];
    await this.quick([{ ids: missing }], near);
    const lost = missing.filter((id) => !this.store.has(id));
    const far = lost.length ? this.router.worthwhile(hints.filter((h) => !near.includes(this.pool.normalize(h) ?? '')), 2, 1) : [];
    if (far.length) await this.fetch([{ ids: lost }], { relays: far });
  }
  private async loadStats(ids: string[]) {
    // Deletions too: not every relay acts on them.
    const kinds = [Kind.Note, Kind.Repost, Kind.Reaction, Kind.GenericRepost, Kind.Delete];
    await this.loadCached({ kinds, '#e': ids });
    // Two general relays know most replies and likes. The author's inbox knows more, but only counts are at stake:
    // it is asked when it is connected anyway. Opening the note asks it in any case.
    const byRelay = new Map<string, Set<string>>(this.best(this.router.defaults, 2).map((u) => [u, new Set(ids)]));
    const inboxes = new Map<string, Set<string>>();
    for (const id of ids) {
      const author = this.store.get(id)?.pubkey;
      for (const u of ((author && this.router.inbox(author)) || []).slice(0, 2)) if (!byRelay.has(u) && !this.router.indexers.includes(u)) inboxes.set(u, (inboxes.get(u) ?? new Set()).add(id));
    }
    for (const u of [...inboxes.keys()].filter(this.pool.isOpen).slice(0, 4)) byRelay.set(u, inboxes.get(u)!);
    const now = Math.floor(Date.now() / 1000);
    await Promise.all(
      [...byRelay].map(async ([url, s]) => {
        // Asked before in this session: only what came since.
        const since = (id: string) => this.statsAt.get(`${url} ${id}`) ?? 0;
        const [again, first] = [[...s].filter(since), [...s].filter((id) => !since(id))];
        const filters = [
          ...(first.length ? [{ kinds, '#e': first, limit: STATS_PAGE }] : []),
          ...(again.length ? [{ kinds, '#e': again, limit: STATS_PAGE, since: Math.min(...again.map(since)) - 600 }] : []),
        ];
        const r = await this.fetch(filters, { relays: [url] });
        if (r.answered.length) for (const id of s) this.statsAt.set(`${url} ${id}`, now);
      }),
    );
  }
  private statsAt = new Map<string, number>();

  private statsCache = new Map<string, { me: string | null; value: NoteStats; stale: boolean }>();
  /** Cached until something referring to the note changes; safe as a React snapshot. */
  noteStats(id: string): NoteStats {
    const me = this.session.pubkey;
    const hit = this.statsCache.get(id);
    if (hit && hit.me === me && !hit.stale) return hit.value;
    const replies = new Set<string>();
    const likes = new Set<string>();
    const reposts = new Set<string>();
    const emoji = new Map<string, { what: Reaction; who: Set<string> }>();
    for (const e of this.store.query({ '#e': [id] })) {
      if (e.kind === Kind.Note) {
        const marked = e.tags.find((t) => t[0] === 'e' && t[1] === id);
        if (marked?.[3] !== 'mention') replies.add(e.id);
      } else if (e.kind === Kind.Reaction && e.content !== '-') {
        if (reactionTarget(e) !== id) continue;
        likes.add(e.pubkey);
        const what = readReaction(e);
        if (!what) continue;
        const known = emoji.get(what.text) ?? { what, who: new Set<string>() };
        known.who.add(e.pubkey);
        emoji.set(what.text, known);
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
    const liked = !!me && likes.has(me);
    const mine = liked ? [...emoji.values()].find((x) => x.who.has(me))?.what : undefined;
    const next: NoteStats = {
      replies: replies.size, likes: likes.size, reposts: reposts.size, liked, reposted: !!me && reposts.has(me),
      emoji: [...emoji.values()].map((x) => ({ ...x.what, count: x.who.size })).sort((a, b) => b.count - a.count),
      ...(mine ? { mine } : {}),
    };
    const empty = !next.replies && !next.likes && !next.reposts;
    const old = hit?.value;
    // The same counts stay the same object, so nothing is drawn again for them.
    const same = old && old.replies === next.replies && old.likes === next.likes && old.reposts === next.reposts && old.liked === next.liked && old.reposted === next.reposted && old.mine?.text === next.mine?.text && old.emoji.length === next.emoji.length && old.emoji.every((x, i) => x.text === next.emoji[i]!.text && x.count === next.emoji[i]!.count);
    const value = same ? old : empty ? NO_STATS : next;
    this.statsCache.set(id, { me, value, stale: false });
    return value;
  }
  watchStats(id: string, cb: () => void): () => void {
    const expire = () => {
      const hit = this.statsCache.get(id);
      if (hit) hit.stale = true;
    };
    const changed = () => {
      expire();
      cb();
    };
    expire();
    const a = this.store.watchKey(refKey(id), changed);
    // Every like of any note passes through here, and there are many notes on screen.
    const mine = () => {
      const o = this.actions.overlay.get();
      return `${this.session.pubkey} ${o[`like:${id}`]} ${o[`repost:${id}`]}`;
    };
    let was = mine();
    const perhaps = () => {
      const now = mine();
      if (now === was) return;
      was = now;
      changed();
    };
    const b = this.actions.overlay.subscribe(perhaps);
    const c = this.session.state.subscribe(perhaps);
    return () => {
      a();
      b();
      c();
    };
  }
  watchReplaceable = (kind: number, pubkey: string, cb: () => void, d = '') => this.store.watchKey(replaceKey(kind, pubkey, d), cb);
  watchEvent = (id: string, cb: () => void) => this.store.watchKey(idKey(id), cb);

  /** Shared by key, so a tab keeps its list and position data while other screens come and go. */
  timeline(key: string, given: TimelineOptions): Timeline {
    const options = { ...given, name: key };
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

  /** Shows everything a list holds back, before anyone has seen it. */
  showAll(key: string) {
    this.timelines.get(key)?.showNew();
  }

  async destroy(): Promise<void> {
    clearTimeout(this.memoTimer);
    clearInterval(this.tidyTimer);
    for (const t of this.timelines.values()) t.stop();
    for (const b of [this.profiles, this.events, this.stats]) b.clear();
    this.own.close();
    this.addresses.stop();
    this.queue.stop();
    this.pool.destroy();
    await this.db.close();
  }
}
