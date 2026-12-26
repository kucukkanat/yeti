import { createStore } from '../lib/store.ts';
import { nowSeconds } from '../lib/time.ts';
import type { FetchResult, NostrClient } from './client.ts';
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
  private awaiting = new Map<string, () => void>();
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

  private get pageSize() {
    return this.options.pageSize ?? 40;
  }
  private accepts(e: NostrEvent): boolean {
    const o = this.options;
    // Otherwise one wrong clock sits at the top for good and hides everything newer.
    if (e.created_at > nowish() && !this.client.local.has(e.id)) return false;
    if (this.client.actions.isMuted(e.pubkey)) return false;
    if (!o.replies && isReply(e)) return false;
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
    await this.client.loadCached({ ...filter, until: nowish(), limit: this.pageSize * 3 });
    if (run !== this.run) return;
    if (!this.settled) {
      // A single note that another part of the app happened to fetch is not a cached feed: settling on it
      // would hold back everything newer. Only what came from disk counts, unless this list was complete before.
      const all = this.client.store.query(filter).filter((e) => this.accepts(e));
      const cached = all.filter((e) => this.options.known || this.client.fromDisk.has(e.id)).slice(0, this.pageSize);
      for (const e of cached) this.shown.set(e.id, e);
      if (cached.length) {
        this.settled = true;
        this.frontier = cached.at(-1)!.created_at;
        this.anchor = cached[0]!.created_at;
        this.changed({ added: all.filter((e) => !this.shown.has(e.id)), removed: [] });
      }
      this.derive();
    }
    if (filter.authors) {
      // Route with what is known now; if better addresses turn up, reopen on the right relays.
      this.routing = true;
      void this.client.ensureRelayLists(filter.authors).then((learned) => {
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
      const newestShown = Math.max(0, ...[...this.shown.values()].map((e) => e.created_at));
      if (edge > newestShown) this.gapAt = edge;
      else this.frontier = Math.max(Math.min(this.frontier, edge || this.frontier), 0);
    }
    this.state.set((s) => ({ ...s, status: 'ready', offline, end: !offline && !this.gapAt && edge === 0 && this.frontier === 0 }));
    this.derive();
    if (flooded) void this.loadMore();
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
    this.derive();
  }

  private derive() {
    const byNote = new Map<string, TimelineItem>();
    const list = [...this.shown.values()].filter((e) => this.accepts(e)).sort(byNewest);
    for (const e of list) {
      const id = originalId(e);
      if (!id) continue;
      if (e.id === id) byNote.set(id, { id, event: e, at: e.created_at });
      else if (!byNote.has(id)) {
        const event = this.client.store.get(id);
        if (!event) this.await(id, e);
        if (event && this.client.actions.isMuted(event.pubkey)) continue;
        byNote.set(id, { id, repost: e, at: e.created_at, ...(event ? { event } : {}) });
      }
    }
    const items = [...byNote.values()].sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1));
    if (this.settled && this.anchor === Infinity && items[0]) this.anchor = items[0].at;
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
    const off = this.client.watchEvent(id, () => {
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
    if (this.settled && this.state.get().items.length) this.anchor = at;
  }

  /** Merge held notes. Scroll to the top afterwards. */
  showNew() {
    if (this.gapAt) {
      // Drop cached notes below the hole; loadMore brings them back in order.
      this.frontier = this.gapAt;
      this.gapAt = 0;
      this.trim();
      this.state.set((s) => ({ ...s, end: false }));
    }
    for (const [id, e] of this.held) this.shown.set(id, e);
    this.held.clear();
    this.anchor = this.shown.size ? Math.max(...[...this.shown.values()].map((e) => e.created_at)) : Infinity;
    this.derive();
  }

  async loadMore(): Promise<void> {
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
      const r = await this.client.fetch([filter], this.options.hints ? { hints: this.options.hints } : {});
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
    this.closeLive?.();
    this.unwatch?.();
    this.unsession?.();
    this.awaiting.forEach((off) => off());
    this.awaiting.clear();
    this.unsession = undefined;
  }
}
