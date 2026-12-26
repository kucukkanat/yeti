import { createStore } from '../lib/store.ts';
import { nowSeconds } from '../lib/time.ts';
import type { FetchResult, Live, NostrClient } from './client.ts';
import { isNoise } from './content.ts';
import { byNewest, type Change } from './event-store.ts';
import type { Replay } from './relay.ts';
import { isReply } from './threads.ts';
import type { Filter, NostrEvent } from './types.ts';
import { Kind, tagValue } from './types.ts';

export interface TimelineOptions {
  filter: Filter;
  /** Show replies as well as top-level notes. Default false. */
  replies?: boolean;
  /** Extra test for each event. Keep the reference stable. */
  accept?: (e: NostrEvent) => boolean;
  pageSize?: number;
  hints?: string[];
  /** Under this name the stretch of time that is complete on disk is remembered. */
  name?: string;
  /** Set by the client when this list was complete earlier in this session. */
  known?: boolean;
}
export interface TimelineItem {
  /** Id of the note to show. Also the React key. */
  id: string;
  /** Missing while a reposted original is still loading; useEvent(id) fills it in. */
  event?: NostrEvent;
  repost?: NostrEvent;
  /** When it entered this timeline. */
  at: number;
}
export interface TimelineState {
  items: TimelineItem[];
  /** Notes waiting above the current position. Show "2 new" and call showNew(). */
  newCount: number;
  /** The first few people behind those notes. */
  newAuthors: string[];
  status: 'loading' | 'ready';
  loadingMore: boolean;
  /** Nothing older exists. */
  end: boolean;
  /** True when no relay answered the last request. */
  offline: boolean;
}

/** Clocks run a little fast here and there. Anything further ahead waits until its time has come. */
const AHEAD = 300;
/** Overlap when asking for news, for notes that reached a relay late. */
const LATE = 120;
/** Asks for older notes when fewer than this many are left to read. */
const AHEAD_ITEMS = 20;
/** How long a reposted note may take to turn up. */
const GIVE_UP = 9000;
/** Page size for filling a hole, and after how many pages the rest is left for scrolling. */
const MEND_PAGE = 100;
const MEND_PAGES = 3;
/** Someone just followed gets more: their notes belong between those already on screen. */
const JOIN_PAGES = 20;
/** Relays cap one answer at limits of their own. Fewer than this were not cut off. */
const CUT = 20;

/** A stretch of time in which notes are known to be missing. */
interface Hole {
  filter: Filter;
  /** Missing at this relay only; otherwise wherever the filter leads. */
  url?: string;
  since: number;
  until: number;
  /** Once filled, the coverage of the list counts for these too. */
  joins?: string[];
}
/** The stretch that is complete on disk, for whom, and for which question. */
interface Range {
  from: number;
  to: number;
  who: string[];
  what: string;
}
/** Lists without authors cover everyone or nobody. */
const EVERYONE = ['*'];
const whoOf = (f: Filter) => f.authors ?? EVERYONE;
const whatOf = ({ authors: _, ...rest }: Filter) => JSON.stringify(rest);
const short = (who: string) => who.slice(0, 16);

const nowish = () => nowSeconds() + AHEAD;

/** What an event says about itself never changes, and long lists are gone through often. */
const facts = new WeakMap<NostrEvent, { reply: boolean; noise: boolean; words: string }>();
function factsOf(e: NostrEvent) {
  let f = facts.get(e);
  if (!f) facts.set(e, (f = { reply: isReply(e), noise: isNoise(e), words: e.content.replace(/\s+/g, ' ').trim() }));
  return f;
}

const originalId = (e: NostrEvent) => (e.kind === Kind.Repost || e.kind === Kind.GenericRepost ? tagValue(e, 'e') : e.id);

/**
 * A chronological list that never moves under the reader. Cached notes paint first, anything newer
 * than the anchor is held back until showNew(), older notes page in without gaps.
 */
export class Timeline {
  readonly state = createStore<TimelineState>({ items: [], newCount: 0, newAuthors: [], status: 'loading', loadingMore: false, end: false, offline: false });
  private shown = new Map<string, NostrEvent>();
  private held = new Map<string, NostrEvent>();
  /** Everything at or after this second has been fetched. */
  private frontier = Infinity;
  /** Set when the first network page did not reach the cached notes: there is a hole below it. */
  private gapAt = 0;
  private anchor = Infinity;
  /** The first screen is complete; from here on nothing may be inserted above the reader. */
  private settled = false;
  /** Still finding out where these authors publish, so the first page may be partial. */
  private routing = false;
  /** Reposted notes that nobody has any more. */
  private lost = new Set<string>();
  private lostTimers = new Set<ReturnType<typeof setTimeout>>();
  private met = new Set<string>();
  private awaiting = new Map<string, () => void>();
  /** Complete up to here: nothing between the frontier and this second is missing. */
  private until = 0;
  /** The first page of this connection is in, so what follows continues it. */
  private connected = false;
  /** Those for whom the stretch from the frontier up to `until` is complete. Whoever is followed later joins when their notes are in. */
  private covers = new Set<string>();
  private holes: Hole[] = [];
  private mending?: Promise<void>;
  private rangeTimer?: ReturnType<typeof setTimeout>;
  private started = false;
  private run = 0;
  private request = 0;
  private closeLive?: Live;
  private unwatch?: () => void;
  private users = 0;
  private stopTimer?: ReturnType<typeof setTimeout>;
  private unsession?: () => void;

  constructor(
    private readonly client: NostrClient,
    private options: TimelineOptions,
    private readonly ondispose: () => void = () => undefined,
  ) {}

  /** Starts on the first user and stops a minute after the last one leaves. */
  retain(): () => void {
    this.users++;
    clearTimeout(this.stopTimer);
    if (!this.started) void this.start();
    return () => {
      if (--this.users === 0)
        this.stopTimer = setTimeout(() => {
          this.stop();
          this.ondispose();
        }, 60000);
    };
  }

  /** Swap the query (for example after following someone) while keeping what is on screen. */
  update(options: TimelineOptions) {
    const same = JSON.stringify(options.filter) === JSON.stringify(this.options.filter) && options.replies === this.options.replies && options.accept === this.options.accept;
    const { filter: before, replies, accept } = this.options;
    this.options = options;
    if (same || !this.started) return;
    const now = new Set(whoOf(options.filter));
    const sameQuestion = whatOf(before) === whatOf(options.filter);
    if (sameQuestion) {
      for (const p of this.covers) if (!now.has(p)) this.covers.delete(p);
    } else this.covers.clear();
    this.unwatch?.();
    for (const m of [this.shown, this.held]) for (const [id, e] of m) if (!this.matches(e)) m.delete(id);
    if (!this.shown.size) {
      this.settled = false;
      this.anchor = this.frontier = Infinity;
      this.until = this.gapAt = 0;
      this.covers.clear();
    } else {
      const old = new Set(whoOf(before));
      if (sameQuestion && options.replies === replies && options.accept === accept && this.connected && [...now].every((p) => old.has(p))) {
        // Someone left. What is open brings everything the others write.
        this.watch();
        this.complete(this.until);
        this.derive();
        return;
      }
    }
    this.closeLive?.();
    void this.start();
  }
  private watch() {
    this.unwatch = this.client.store.watch([this.options.filter], (c) => this.changed(c));
  }

  /** Everything this list holds, for deciding what may be forgotten. */
  *ids(): Iterable<string> {
    yield* this.shown.keys();
    yield* this.held.keys();
    for (const e of this.shown.values()) if (e.kind !== Kind.Note) yield originalId(e) ?? '';
  }

  private get pageSize() {
    return this.options.pageSize ?? 40;
  }
  private accepts(e: NostrEvent): boolean {
    const o = this.options;
    // Otherwise one wrong clock sits at the top for good and hides everything newer.
    if (e.created_at > nowish() && !this.client.local.has(e.id)) return false;
    if (this.client.actions.isHidden(e)) return false;
    if (!o.replies && factsOf(e).reply) return false;
    if (factsOf(e).noise && !this.client.local.has(e.id)) return false;
    return !o.accept || o.accept(e);
  }
  private matches = (e: NostrEvent) => {
    const { authors, kinds } = this.options.filter;
    return (!authors || authors.includes(e.pubkey)) && (!kinds || kinds.includes(e.kind)) && this.accepts(e);
  };

  private async start() {
    this.started = true;
    const run = ++this.run;
    const { filter } = this.options;
    this.watch();
    this.unsession ??= this.client.actions.muteVersion.subscribe(() => this.derive());
    const { name } = this.options;
    const [saved] = await Promise.all([
      this.settled || !name ? undefined : this.client.db.get<Range>(`range:${name}`),
      this.client.loadCached({ ...filter, until: nowish(), limit: Math.ceil(this.pageSize * 1.5) }),
    ]);
    if (run !== this.run) return;
    const known = new Set(saved?.what === whatOf(filter) ? saved.who : []);
    const covers = whoOf(filter).filter((p) => known.has(short(p)));
    const range = covers.length ? saved : undefined;
    if (!this.settled) {
      // A single note that another part of the app happened to fetch is not a cached feed: settling on it
      // would hold back everything newer. Only what came from disk counts, unless this list was complete before.
      const all = this.client.store.query(filter).filter((e) => this.accepts(e));
      // The disk also holds single notes from profiles and threads. Outside the stretch that was read without a break,
      // they would look like the whole story and hide what lies between them.
      // My own are always known: also one written offline a moment before the app was closed.
      const inside = (e: NostrEvent) => !range || e.pubkey === this.client.session.pubkey || (e.created_at >= range.from && e.created_at <= range.to);
      // Without such a stretch there are only strays: wait for the first page, or for the news that there is none.
      const cached = name && !range && !this.options.known ? [] : all.filter((e) => (this.options.known || this.client.fromDisk.has(e.id)) && inside(e)).slice(0, this.pageSize);
      if (cached.length) for (const id of this.shown.keys()) if (!this.client.local.has(id)) this.shown.delete(id);
      for (const e of cached) this.shown.set(e.id, e);
      if (cached.length) {
        this.settled = true;
        this.frontier = cached.at(-1)!.created_at;
        this.anchor = cached[0]!.created_at;
        this.until = range?.to ?? this.anchor;
        this.covers = new Set(range ? covers : whoOf(filter));
        this.changed({ added: all.filter((e) => !this.shown.has(e.id)), removed: [] });
      }
      this.derive();
    }
    if (filter.authors) {
      // Route with what is known now; if better addresses turn up, reopen on the right relays.
      this.routing = true;
      // The addresses can take long to arrive. A first page from the usual relays is better than none.
      const patience = setTimeout(() => {
        if (run !== this.run || !this.routing) return;
        this.routing = false;
        if (this.partial) this.firstPage(this.partial);
      }, 2500);
      void this.client.ensureRelayLists(filter.authors).then((learned) => {
        clearTimeout(patience);
        if (run !== this.run) return;
        this.routing = false;
        if (learned) this.open(run);
        else if (this.partial) this.firstPage(this.partial);
      });
    }
    this.open(run);
  }

  private open(run: number) {
    this.closeLive?.();
    this.partial = undefined;
    this.connected = false;
    // The first page looks for itself how far it reaches.
    this.holes = [];
    const request = ++this.request;
    this.closeLive = this.client.live([{ ...this.options.filter, limit: this.pageSize }], {
      ...(this.options.hints ? { hints: this.options.hints } : {}),
      onready: (r) => {
        // Signatures of an earlier request may still have been in line when it was replaced.
        if (run === this.run && request === this.request) this.firstPage(r);
      },
      onagain: (url, replay) => {
        if (run === this.run && request === this.request) this.resumed(url, replay);
      },
    });
  }
  private partial?: FetchResult;
  /** Oldest point that every relay has covered, or 0 when they all ran dry. */
  private covered(r: FetchResult): number {
    let edge = 0;
    for (const p of r.pages.values()) if (p.count >= this.pageSize) edge = Math.max(edge, p.oldest);
    return edge;
  }
  /**
   * A relay is back after an interruption. It was asked for what came since, but one answer has a limit:
   * after a night without a connection most of it can lie below that.
   */
  private resumed(url: string, { filters, since, count, oldest }: Replay) {
    if (!this.connected) {
      // Nobody had answered until now, so this is the first page after all.
      if (this.state.get().status !== 'ready') return;
      if (this.frontier === Infinity) this.settled = false;
      this.routing = false;
      this.firstPage({ answered: [url], pages: new Map([[url, { count, oldest }]]), events: [] });
      return;
    }
    const from = since ?? this.frontier;
    if (count >= Math.min(CUT, this.pageSize) && oldest > from) for (const filter of filters) this.holes.push({ filter, url, since: from, until: oldest });
    void this.mend();
  }

  /** Fills the holes, newest notes first. What does not get an answer stays on the list for the next occasion. */
  private mend(): Promise<void> {
    this.wanted = true;
    return (this.mending ??= (async () => {
      while (this.wanted) {
        this.wanted = false;
        await this.fill();
      }
      this.mending = undefined;
    })());
  }
  private wanted = false;
  private async fill() {
    // Never at once: more than one relay may be back in the same moment.
    await Promise.resolve();
    const later: Hole[] = [];
    let { request } = this;
    for (;;) {
      if (request !== this.request) {
        // Opened anew: these belonged to the request before.
        later.length = 0;
        ({ request } = this);
      }
      const hole = this.holes[0];
      if (!hole || !this.started) break;
      const done = await this.fillOne(hole);
      if (request !== this.request) continue;
      this.holes = this.holes.filter((h) => h !== hole);
      if (!done) later.push(hole);
      else {
        // Someone may have been unfollowed again meanwhile.
        const wanted = new Set(whoOf(this.options.filter));
        hole.joins?.forEach((p) => wanted.has(p) && this.covers.add(p));
      }
    }
    this.holes = later;
    if (!this.started) return;
    if (this.whole()) this.complete(nowSeconds());
    this.collect();
    this.derive();
    if (!later.length) this.state.set((x) => ({ ...x, offline: false, end: this.ended() }));
  }
  private async fillOne(hole: Hole): Promise<boolean> {
    const { run, request } = this;
    for (let i = 0; hole.until >= hole.since; i++) {
      if (i >= (hole.joins ? JOIN_PAGES : MEND_PAGES)) {
        // More than anyone reads in one go. From here on it is a list with a gap, and scrolling brings the rest.
        this.gapAt = Math.max(this.gapAt, hole.until);
        return true;
      }
      const filter = { ...hole.filter, since: hole.since, until: hole.until, limit: MEND_PAGE };
      const r = await this.client.fetch([filter], hole.url ? { relays: [hole.url] } : { patience: 900, ...(this.options.hints ? { hints: this.options.hints } : {}) });
      if (run !== this.run || request !== this.request || !r.answered.length) return false;
      let edge = -1;
      for (const p of r.pages.values()) if (p.count >= Math.min(CUT, this.pageSize)) edge = Math.max(edge, p.oldest);
      if (edge < 0) break;
      // A full page inside a single second cannot be paged by time; step over it.
      hole.until = edge < hole.until ? edge : hole.until - 1;
      // Also what was in the store before and does not count as news.
      this.collect();
      this.derive();
    }
    return true;
  }
  /** Nothing is known to be missing, and every relay is connected. */
  private whole = () => this.connected && !this.gapAt && !this.holes.some((h) => h.url) && !!this.closeLive?.standing();

  private firstPage(r: FetchResult) {
    if (!this.settled && this.routing) {
      this.partial = r;
      return;
    }
    this.partial = undefined;
    let edge = this.covered(r);
    // A whole page of notes from the future says nothing about today.
    const flooded = edge > nowish();
    if (flooded) edge = nowSeconds();
    const offline = !r.answered.length;
    if (!this.settled) {
      this.settled = true;
      if (!offline) {
        this.frontier = edge;
        this.covers = new Set(whoOf(this.options.filter));
      }
      // Better the few notes there are than none.
      else for (const e of this.client.store.query(this.options.filter)) if (this.accepts(e)) this.shown.set(e.id, e);
      this.trim();
      this.collect();
    } else if (!offline) {
      const newestShown = this.until || Math.max(0, ...[...this.shown.values()].map((e) => e.created_at));
      // What is on screen was complete without them. Their part of it is fetched on its own.
      const joins = whoOf(this.options.filter).filter((p) => !this.covers.has(p));
      const top = edge > newestShown ? newestShown : edge;
      if (joins.length && Number.isFinite(this.frontier) && top > this.frontier)
        this.holes.push({ filter: this.options.filter.authors ? { ...this.options.filter, authors: joins } : this.options.filter, since: Math.max(0, this.frontier), until: top, joins });
      else for (const p of joins) this.covers.add(p);
      if (edge > newestShown) this.gapAt = edge;
      else {
        this.gapAt = 0;
        this.frontier = Math.max(Math.min(this.frontier, edge || this.frontier), 0);
      }
      this.collect();
    }
    this.connected = !offline;
    if (!offline && this.whole()) this.complete(nowSeconds());
    this.state.set((s) => ({ ...s, status: 'ready', offline, end: !offline && this.ended() }));
    this.derive();
    if (this.holes.length) void this.mend();
    if (flooded) void this.loadMore();
  }

  private ended = () => this.frontier <= 0 && !this.gapAt && !this.holes.length;

  /** Everything from the frontier up to this second is here. Remembered, so that the next visit can show it without a hole. */
  private complete(to: number) {
    this.until = Math.max(this.until, Math.min(to, nowSeconds()));
    if (!this.options.name) return;
    this.rangeTimer ??= setTimeout(() => {
      this.rangeTimer = undefined;
      if (this.gapAt || !Number.isFinite(this.frontier)) return;
      const range: Range = { from: this.frontier, to: this.until, who: [...this.covers].map(short), what: whatOf(this.options.filter) };
      void this.client.db.set(`range:${this.options.name}`, range);
    }, 1000);
  }

  /** Below the frontier some relays may have notes we have not seen, so nothing there is shown yet. */
  private trim() {
    for (const [id, e] of this.shown) if (e.created_at < this.frontier && !this.client.local.has(id) && Number.isFinite(this.frontier)) this.shown.delete(id);
  }
  /** Pull in stored events that are within the covered range. */
  private collect() {
    for (const e of this.client.store.query(this.options.filter))
      if (e.created_at >= this.frontier && !this.shown.has(e.id) && !this.held.has(e.id) && this.accepts(e)) (e.created_at > this.anchor ? this.held : this.shown).set(e.id, e);
  }

  private changed(c: Change) {
    let shown = false;
    for (const id of c.removed) {
      if (this.shown.delete(id)) shown = true;
      this.held.delete(id);
    }
    for (const e of c.added) {
      if (!this.accepts(e)) continue;
      if (!this.client.local.has(e.id) && e.created_at > this.anchor) this.held.set(e.id, e);
      else if (this.client.local.has(e.id) || !this.settled || e.created_at >= this.frontier) {
        this.shown.set(e.id, e);
        shown = true;
      }
    }
    const newest = c.added[0] && Math.max(...c.added.map((e) => (this.client.local.has(e.id) ? 0 : e.created_at)));
    if (newest && this.whole()) this.complete(newest);
    // Most of what arrives waits above the reader. The list itself is the same then.
    if (shown || !this.derived) this.derive();
    else this.count();
  }

  private derived?: ReadonlySet<string>;
  private derive() {
    const byNote = new Map<string, TimelineItem>();
    /** Text by author: some programs send the same note again and again. The latest one is enough. */
    const said = new Map<string, number>();
    const again = (e: NostrEvent) => {
      const { words } = factsOf(e);
      if (!words || this.client.local.has(e.id)) return false;
      const key = `${e.pubkey}:${words}`;
      const last = said.get(key);
      // "Good morning" may come back tomorrow.
      if (last !== undefined && (words.length > 40 || last - e.created_at < 6 * 3600)) return true;
      said.set(key, e.created_at);
      return false;
    };
    const list = [...this.shown.values()].filter((e) => this.accepts(e)).sort(byNewest);
    for (const e of list) {
      const id = originalId(e);
      if (!id) continue;
      if (e.id === id) {
        if (!byNote.has(id) && again(e)) continue;
        byNote.set(id, { id, event: e, at: e.created_at });
      } else if (!byNote.has(id)) {
        const event = this.client.store.get(id);
        if (!event) this.await(id, e);
        if (event ? this.client.actions.isHidden(event) || event.kind !== Kind.Note || factsOf(event).noise : this.lost.has(id)) continue;
        byNote.set(id, { id, repost: e, at: e.created_at, ...(event ? { event } : {}) });
      }
    }
    const items = [...byNote.values()].sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1));
    if (this.settled && this.anchor === Infinity && items[0]) this.anchor = items[0].at;
    // Names and pictures of whoever comes next, so that they are there when their note is.
    for (const { event } of items)
      if (event && !this.met.has(event.pubkey)) {
        this.met.add(event.pubkey);
        this.client.needPerson(event.pubkey);
      }
    const prev = new Map(this.state.get().items.map((i) => [i.id, i]));
    // Keep object identity so memoised rows do not render again.
    const stable = items.map((i) => {
      const p = prev.get(i.id);
      return p && p.at === i.at && p.event === i.event && p.repost === i.repost ? p : i;
    });
    this.derived = new Set(byNote.keys());
    this.count(stable.length === prev.size && this.state.get().items.every((p, i) => p === stable[i]) ? undefined : stable);
  }
  /** What waits above the reader, together with a list that has changed. */
  private count(items?: TimelineItem[]) {
    const fresh = [...this.held.values()].filter((e) => this.accepts(e) && !this.derived?.has(originalId(e) ?? '')).sort(byNewest);
    const newCount = new Set(fresh.map(originalId)).size;
    const newAuthors = [...new Set(fresh.map((e) => e.pubkey))].slice(0, 3);
    this.state.set((s) => {
      const authors = newAuthors.length === s.newAuthors.length && newAuthors.every((p, i) => p === s.newAuthors[i]) ? s.newAuthors : newAuthors;
      if (!items && newCount === s.newCount && authors === s.newAuthors) return s;
      return { ...s, items: items ?? s.items, newCount, newAuthors: authors };
    });
  }

  private await(id: string, repost: NostrEvent) {
    if (this.awaiting.has(id)) return;
    // The original was deleted, or its relay is gone. An empty card would stay for ever.
    const timer = setTimeout(() => {
      this.lostTimers.delete(timer);
      if (this.client.store.has(id)) return;
      this.lost.add(id);
      this.derive();
    }, this.client.config.relayOptions?.eoseMs ?? GIVE_UP);
    this.lostTimers.add(timer);
    const off = this.client.watchEvent(id, () => {
      this.lost.delete(id);
      this.awaiting.get(id)?.();
      this.awaiting.delete(id);
      this.derive();
    });
    this.awaiting.set(id, off);
    const hint = repost.tags.find((t) => t[0] === 'e')?.[2];
    this.client.needEvent(id, hint ? [hint] : [], tagValue(repost, 'p'));
  }

  /** Tell the timeline which item is at the top of the viewport (its `at`). Anything newer is held back. */
  setAnchor(at: number) {
    // While the first page is still coming in there is no order to protect yet.
    const { items, end, offline } = this.state.get();
    if (!this.settled || !items.length) return;
    this.anchor = at;
    // The next page should be here before the reader is.
    const below = items.length - 1 - items.findIndex((i) => i.at <= at);
    if (below < AHEAD_ITEMS && !end && !offline) void this.loadMore();
  }

  /** Merge held notes. Scroll to the top afterwards. */
  showNew() {
    if (this.gapAt) {
      // Drop cached notes below the hole; loadMore brings them back in order.
      this.frontier = this.gapAt;
      this.gapAt = 0;
      this.trim();
      for (const [id, e] of this.held) if (e.created_at < this.frontier) this.held.delete(id);
      // Holes below no longer matter. Above, everyone was asked.
      this.holes = this.holes.flatMap((h) => (h.until > this.frontier ? [Object.assign(h, { since: Math.max(h.since, this.frontier) })] : []));
      if (!this.holes.some((h) => h.joins)) this.covers = new Set(whoOf(this.options.filter));
      if (this.whole()) this.complete(nowSeconds());
      this.state.set((s) => ({ ...s, end: false }));
    }
    for (const [id, e] of this.held) this.shown.set(id, e);
    this.held.clear();
    this.anchor = this.shown.size ? Math.max(...[...this.shown.values()].map((e) => e.created_at)) : Infinity;
    this.derive();
  }

  /** Older notes. Calls while a page is on its way share it. */
  loadMore(): Promise<void> {
    return (this.paging ??= this.page().finally(() => (this.paging = undefined)));
  }
  private paging?: Promise<void>;
  private async page(): Promise<void> {
    const s = this.state.get();
    if (s.loadingMore || s.end || !this.settled) return;
    const run = this.run;
    this.state.set({ ...s, loadingMore: true });
    const before = s.items.length;
    if (this.holes.length) void this.mend();
    let end = this.frontier <= 0;
    let offline = false;
    // Pages can be all replies or all muted; keep going a few times before giving control back.
    for (let i = 0; i < 4 && !end && !offline; i++) {
      const until = Number.isFinite(this.frontier) ? this.frontier : Math.floor(Date.now() / 1000);
      const filter = { ...this.options.filter, until, limit: this.pageSize };
      await this.client.loadCached(filter);
      const r = await this.client.fetch([filter], { patience: 900, ...(this.options.hints ? { hints: this.options.hints } : {}) });
      if (run !== this.run) break;
      offline = !r.answered.length;
      if (offline) {
        const older = this.client.store.query({ ...filter, limit: this.pageSize });
        this.frontier = Math.min(until, older.at(-1)?.created_at ?? until);
      } else {
        const edge = this.covered(r);
        // A full page inside a single second cannot be paged by time; step over it.
        this.frontier = Math.max(0, edge >= until ? until - 1 : edge);
        end = this.frontier === 0;
        if (!this.gapAt) this.complete(this.until);
      }
      this.collect();
      this.derive();
      if (this.state.get().items.length >= before + 5) break;
    }
    if (end) {
      // Nothing older. What is missing further up is still to come, though.
      await this.mending;
      offline = this.holes.length > 0;
    }
    this.state.set((x) => ({ ...x, loadingMore: false, end: end && this.ended(), offline }));
  }

  /** Pull to refresh: asks again and shows whatever is new. */
  async refresh(): Promise<void> {
    const run = this.run;
    const newest = Math.min(nowSeconds(), Math.max(0, ...[...this.shown.values(), ...this.held.values()].map((e) => (this.client.local.has(e.id) ? 0 : e.created_at))));
    const r = await this.client.fetch([{ ...this.options.filter, ...(newest ? { since: newest - LATE } : {}), until: nowish(), limit: this.pageSize }], this.options.hints ? { hints: this.options.hints } : {});
    if (run !== this.run) return;
    const edge = this.covered(r);
    if (edge > newest) this.gapAt = edge;
    // Also what was in memory already, but not due yet when it arrived.
    for (const e of this.client.store.query({ ...this.options.filter, since: Math.max(0, newest - LATE) })) if (!this.shown.has(e.id) && this.accepts(e)) this.held.set(e.id, e);
    if (this.holes.length) void this.mend();
    this.state.set((s) => ({ ...s, offline: !r.answered.length }));
    this.showNew();
  }

  stop() {
    this.run++;
    this.started = false;
    clearTimeout(this.stopTimer);
    clearTimeout(this.rangeTimer);
    this.rangeTimer = undefined;
    this.closeLive?.();
    this.unwatch?.();
    this.unsession?.();
    this.awaiting.forEach((off) => off());
    this.awaiting.clear();
    this.lostTimers.forEach(clearTimeout);
    this.lostTimers.clear();
    this.unsession = undefined;
  }
}
