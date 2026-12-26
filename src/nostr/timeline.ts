import { createStore } from '../lib/store.ts';
import { nowSeconds } from '../lib/time.ts';
import type { FetchResult, NostrClient } from './client.ts';
import { isNoise } from './content.ts';
import { byNewest, type Change } from './event-store.ts';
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
const nowish = () => nowSeconds() + AHEAD;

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
  private rangeTimer?: ReturnType<typeof setTimeout>;
  private started = false;
  private run = 0;
  private request = 0;
  private closeLive?: () => void;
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
    this.options = options;
    if (same || !this.started) return;
    this.closeLive?.();
    this.unwatch?.();
    for (const m of [this.shown, this.held]) for (const [id, e] of m) if (!this.matches(e)) m.delete(id);
    if (!this.shown.size) {
      this.settled = false;
      this.anchor = this.frontier = Infinity;
    }
    void this.start();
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
    if (!o.replies && isReply(e)) return false;
    if (isNoise(e) && !this.client.local.has(e.id)) return false;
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
    this.unwatch = this.client.store.watch([filter], (c) => this.changed(c));
    this.unsession ??= this.client.actions.muteVersion.subscribe(() => this.derive());
    const { name } = this.options;
    const [range] = await Promise.all([
      this.settled || !name ? undefined : this.client.db.get<{ from: number; to: number }>(`range:${name}`),
      this.client.loadCached({ ...filter, until: nowish(), limit: Math.ceil(this.pageSize * 1.5) }),
    ]);
    if (run !== this.run) return;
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
    const request = ++this.request;
    this.closeLive = this.client.live([{ ...this.options.filter, limit: this.pageSize }], {
      ...(this.options.hints ? { hints: this.options.hints } : {}),
      onready: (r) => {
        // Signatures of an earlier request may still have been in line when it was replaced.
        if (run === this.run && request === this.request) this.firstPage(r);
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
      if (!offline) this.frontier = edge;
      // Better the few notes there are than none.
      else for (const e of this.client.store.query(this.options.filter)) if (this.accepts(e)) this.shown.set(e.id, e);
      this.trim();
      this.collect();
    } else if (!offline) {
      const newestShown = this.until || Math.max(0, ...[...this.shown.values()].map((e) => e.created_at));
      if (edge > newestShown) this.gapAt = edge;
      else this.frontier = Math.max(Math.min(this.frontier, edge || this.frontier), 0);
    }
    this.connected = !offline;
    if (!offline && !this.gapAt) this.complete(nowSeconds());
    this.state.set((s) => ({ ...s, status: 'ready', offline, end: !offline && !this.gapAt && edge === 0 && this.frontier === 0 }));
    this.derive();
    if (flooded) void this.loadMore();
  }

  /** Everything from the frontier up to this second is here. Remembered, so that the next visit can show it without a hole. */
  private complete(to: number) {
    this.until = Math.max(this.until, Math.min(to, nowSeconds()));
    if (!this.options.name) return;
    this.rangeTimer ??= setTimeout(() => {
      this.rangeTimer = undefined;
      if (this.gapAt || !Number.isFinite(this.frontier)) return;
      void this.client.db.set(`range:${this.options.name}`, { from: this.frontier, to: this.until });
    }, 1000);
  }

  /** Below the frontier some relays may have notes we have not seen, so nothing there is shown yet. */
  private trim() {
    for (const [id, e] of this.shown) if (e.created_at < this.frontier && !this.client.local.has(id) && Number.isFinite(this.frontier)) this.shown.delete(id);
  }
  /** Pull in stored events that are within the covered range. */
  private collect() {
    for (const e of this.client.store.query(this.options.filter))
      if (e.created_at >= this.frontier && !this.held.has(e.id) && this.accepts(e)) this.shown.set(e.id, e);
  }

  private changed(c: Change) {
    for (const id of c.removed) {
      this.shown.delete(id);
      this.held.delete(id);
    }
    for (const e of c.added) {
      if (!this.accepts(e)) continue;
      if (this.client.local.has(e.id)) this.shown.set(e.id, e);
      else if (e.created_at > this.anchor) this.held.set(e.id, e);
      else if (!this.settled || e.created_at >= this.frontier) this.shown.set(e.id, e);
    }
    const newest = c.added[0] && Math.max(...c.added.map((e) => (this.client.local.has(e.id) ? 0 : e.created_at)));
    if (newest && this.connected && !this.gapAt) this.complete(newest);
    this.derive();
  }

  private derive() {
    const byNote = new Map<string, TimelineItem>();
    /** Text by author: some programs send the same note again and again. The latest one is enough. */
    const said = new Map<string, number>();
    const again = (e: NostrEvent) => {
      const words = e.content.replace(/\s+/g, ' ').trim();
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
        if (event ? this.client.actions.isHidden(event) || event.kind !== Kind.Note || isNoise(event) : this.lost.has(id)) continue;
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
    const fresh = [...this.held.values()].filter((e) => this.accepts(e) && !byNote.has(originalId(e) ?? '')).sort(byNewest);
    this.state.set((s) => ({
      ...s,
      items: stable,
      newCount: new Set(fresh.map(originalId)).size,
      newAuthors: [...new Set(fresh.map((e) => e.pubkey))].slice(0, 3),
    }));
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
      this.complete(nowSeconds());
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
    let end = false;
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
        this.frontier = edge >= until ? until - 1 : edge;
        end = this.frontier === 0;
        if (!this.gapAt) this.complete(this.until);
      }
      this.collect();
      this.derive();
      if (this.state.get().items.length >= before + 5) break;
    }
    this.state.set((x) => ({ ...x, loadingMore: false, end, offline }));
  }

  /** Pull to refresh: asks again and shows whatever is new. */
  async refresh(): Promise<void> {
    const run = this.run;
    const newest = Math.min(nowSeconds(), Math.max(0, ...[...this.shown.values(), ...this.held.values()].map((e) => e.created_at)));
    const r = await this.client.fetch([{ ...this.options.filter, ...(newest ? { since: newest - LATE } : {}), until: nowish(), limit: this.pageSize }], this.options.hints ? { hints: this.options.hints } : {});
    if (run !== this.run) return;
    const edge = this.covered(r);
    if (edge > newest) this.gapAt = edge;
    // Also what was in memory already, but not due yet when it arrived.
    for (const e of this.client.store.query({ ...this.options.filter, since: Math.max(0, newest - LATE) })) if (!this.shown.has(e.id) && this.accepts(e)) this.held.set(e.id, e);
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
