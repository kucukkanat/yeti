import { links, setBadge } from '@/app';
import { createStore } from '@/lib/store';
import type { NostrClient } from '@/nostr/client';
import { Kind, type NostrEvent } from '@/nostr/types';
import { play } from '@/ui';
import { buildActivity, followedSince, unreadCount, type Entry } from './activity';

export interface ActivityState {
  entries: Entry[];
  ready: boolean;
  offline: boolean;
  /** Everything up to this second has been looked at. */
  seenAt: number;
  end: boolean;
}
const KINDS = [Kind.Note, Kind.Repost, Kind.Reaction, Kind.GenericRepost] as number[];
const PAGE = 150;

/** Replies, mentions, likes, reposts and follows for one account, from start to sign-out. */
export class ActivityFeed {
  readonly state = createStore<ActivityState>({ entries: [], ready: false, offline: false, seenAt: Infinity, end: false });
  private followers: Record<string, number> = {};
  private offs: (() => void)[] = [];
  private oldest = Infinity;
  private pending = false;
  private stopped = false;
  private rolling = false;

  constructor(
    private readonly client: NostrClient,
    private readonly me: string,
  ) {}
  private key = (name: string) => `activity:${name}:${this.me}`;

  async start() {
    const { client, me } = this;
    const now = Math.floor(Date.now() / 1000);
    const [seen, followers] = await Promise.all([client.db.get<number>(this.key('seen')), client.db.get<Record<string, number>>(this.key('followers'))]);
    // The first time on a device, history is history, not news.
    if (seen === undefined) void client.db.set(this.key('seen'), now);
    this.followers = { ...followers, ...this.followers };
    this.state.set((s) => ({ ...s, seenAt: seen ?? now }));
    const filter = { kinds: KINDS, '#p': [me] };
    this.offs.push(client.store.watch([filter], () => this.derive()));
    this.offs.push(client.store.watch([{ kinds: [Kind.Contacts], '#p': [me] }], (c) => this.meet(c.added)));
    this.offs.push(client.actions.muteVersion.subscribe(() => this.derive()));
    await client.loadCached({ ...filter, limit: PAGE });
    if (this.stopped) return;
    this.derive();
    void this.welcome();
    this.offs.push(
      client.live([{ ...filter, limit: PAGE }, { kinds: [Kind.Contacts], '#p': [me], limit: 60 }], {
        onready: (r) => {
          for (const e of client.store.query(filter)) this.oldest = Math.min(this.oldest, e.created_at);
          this.state.set((s) => ({ ...s, ready: true, offline: !r.answered.length }));
          this.derive();
        },
      }),
    );
  }
  stop() {
    this.stopped = true;
    this.offs.forEach((f) => f());
    setBadge('bell', 0);
  }

  private meet(lists: NostrEvent[]) {
    let changed = false;
    for (const l of lists) {
      if (l.pubkey in this.followers || l.pubkey === this.me) continue;
      const at = followedSince(l, this.me);
      // Remembered either way: a later version of the same list is not a new follow.
      this.followers[l.pubkey] = at ?? 0;
      changed = true;
    }
    if (!changed) return;
    void this.client.db.set(this.key('followers'), this.followers);
    this.derive();
    void this.welcome();
  }

  /** The very first person to follow someone gets the red carpet. Only an account made here can know who that is. */
  private async welcome() {
    const { client } = this;
    if (this.rolling || !client.session.account?.made) return;
    const who = Object.entries(this.followers).filter(([p, at]) => at && !client.actions.isMuted(p));
    if (who.length !== 1 || (await client.db.get<boolean>(this.key('carpet'))) || this.rolling) return;
    this.rolling = true;
    // Someone else may be in sight, or the app in the background. It keeps.
    for (;;) {
      if (this.stopped) return;
      if (await play({ id: 'carpet', who: who[0]![0], words: 'Your first follower', to: links.profile(who[0]![0]) })) break;
      await new Promise((r) => setTimeout(r, 4000));
    }
    void client.db.set(this.key('carpet'), true);
  }

  /** Many events arrive together; one pass is enough for all of them. */
  private derive() {
    if (this.pending) return;
    this.pending = true;
    queueMicrotask(() => {
      this.pending = false;
      if (this.stopped) return;
      const { client, me } = this;
      const events = client.store.query({ kinds: KINDS, '#p': [me] });
      const real = Object.fromEntries(Object.entries(this.followers).filter(([, at]) => at));
      const entries = buildActivity(events, real, { me, get: client.store.get, muted: client.actions.isMuted, hidden: client.actions.isHidden });
      for (const e of entries) if (!e.words && e.note) client.needEvent(e.note.id, [], me);
      // The notes that were liked may still be on their way.
      const missing = entries.find((e) => !e.words && e.note);
      if (missing) {
        const off = client.watchEvent(missing.note!.id, () => {
          off();
          this.derive();
        });
      }
      this.state.set((s) => ({ ...s, entries }));
      setBadge('bell', unreadCount(entries, this.state.get().seenAt));
    });
  }

  /** The list has been looked at. */
  markSeen() {
    const newest = this.state.get().entries[0]?.at ?? 0;
    const seenAt = Math.max(Math.floor(Date.now() / 1000), newest);
    this.state.set((s) => ({ ...s, seenAt }));
    setBadge('bell', 0);
    void this.client.db.set(this.key('seen'), seenAt);
  }
  async refresh() {
    const r = await this.client.fetch([{ kinds: KINDS, '#p': [this.me], limit: PAGE }]);
    this.state.set((s) => ({ ...s, offline: !r.answered.length }));
  }
  async older() {
    if (this.state.get().end || !Number.isFinite(this.oldest)) return;
    const r = await this.client.fetch([{ kinds: KINDS, '#p': [this.me], until: this.oldest - 1, limit: PAGE }]);
    if (!r.answered.length) return;
    const count = Math.max(0, ...[...r.pages.values()].map((p) => p.count));
    const next = Math.min(this.oldest, ...[...r.pages.values()].map((p) => p.oldest));
    this.oldest = next;
    if (!count) this.state.set((s) => ({ ...s, end: true }));
  }
}

/** The feed of the signed-in account. Set by the service. */
export const currentActivity = createStore<ActivityFeed | null>(null);
