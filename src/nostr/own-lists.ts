import { createStore } from '../lib/store.ts';
import type { NostrClient } from './client.ts';
import type { PoolSub } from './pool.ts';
import { Kind, type NostrEvent } from './types.ts';

const KINDS: number[] = [Kind.Profile, Kind.Contacts, Kind.Mutes, Kind.Pins, Kind.Bookmarks, Kind.RelayList, Kind.DmRelays, Kind.MediaServers];
/** As many as we publish to; see Router.publishTargets. */
const MAX_WRITE = 8;
const RETRY = [15000, 30000, 60000, 120000, 300000];
const KEEP = 3;

export interface Check {
  /** Connections that hold the person's lists and did not answer. */
  silent: string[];
  /** Nobody answered at all. */
  offline: boolean;
  /** Whether what is in the store can be trusted to be the latest, or to be missing for real. */
  sure(kind: number): boolean;
}
export interface Backup {
  event: NostrEvent;
  /** When it was replaced, in ms. */
  replacedAt: number;
}

/**
 * The signed-in person's own profile and lists. They are published whole, so writing over a version we have
 * not seen would erase it. This keeps them current and knows how sure we are of that.
 */
export class OwnLists {
  /** Kinds that are certain, whether they exist or not. */
  readonly confirmed = createStore<ReadonlySet<number>>(new Set());
  /** Why the people followed are not known yet: connections that stay silent, or none that answers at all. Null when all is well. */
  readonly trouble = createStore<{ silent: readonly string[]; offline: boolean } | null>(null);
  private run = 0;
  private sub?: PoolSub;
  private relays: string[] = [];
  private retry?: ReturnType<typeof setTimeout>;
  private unwatch?: () => void;

  constructor(private readonly client: NostrClient) {}

  private writes(me: string): string[] {
    return (this.client.router.writeRelays(me) ?? this.client.router.defaults).slice(0, MAX_WRITE);
  }

  /** From disk, then the latest from relays, then live. Runs on start and whenever the account changes. */
  async open(): Promise<void> {
    this.close();
    const { client } = this;
    const run = this.run;
    const me = client.session.pubkey;
    if (!me) return;
    await client.loadCached({ kinds: KINDS, authors: [me] });
    if (run !== this.run) return;
    const ready = () => {
      if (run === this.run) client.listsReadyFor.set(me);
    };
    // Shows as soon as the people followed are known, from wherever they turn up.
    const known = () => !!client.store.replaceable(Kind.Contacts, me);
    if (known() || client.session.isFresh) ready();
    const offs = [
      client.watchReplaceable(Kind.Contacts, me, () => known() && ready()),
      client.watchReplaceable(Kind.RelayList, me, () => this.follow(me)),
    ];
    this.unwatch = () => offs.forEach((f) => f());
    this.follow(me);
    const look = async (attempt: number) => {
      const c = await this.check(me, KINDS);
      if (run !== this.run) return;
      const sure = new Set(KINDS.filter(c.sure));
      this.confirmed.set(sure);
      this.trouble.set(sure.has(Kind.Contacts) ? null : { silent: c.silent, offline: c.offline });
      if (sure.has(Kind.Contacts)) ready();
      if (sure.size < KINDS.length) this.retry = setTimeout(() => void look(attempt + 1), RETRY[Math.min(attempt, RETRY.length - 1)]);
    };
    void look(0);
  }
  close() {
    this.run++;
    clearTimeout(this.retry);
    this.unwatch?.();
    this.unwatch = undefined;
    this.sub?.close();
    this.sub = undefined;
    this.relays = [];
    this.confirmed.set(new Set());
    this.trouble.set(null);
  }

  /** Hears about edits made in other apps as they happen. */
  private follow(me: string) {
    const relays = this.writes(me);
    if (this.sub && relays.join() === this.relays.join()) return;
    this.sub?.close();
    this.relays = relays;
    this.sub = this.client.pool.subscribe(relays.map((url) => ({ url, filters: [{ kinds: KINDS, authors: [me] }] })), {
      onevent: (e, url) => void this.client.ingest(e, url),
    });
  }
  /** Every connection that holds the lists is telling us about changes right now. */
  private current(me: string) {
    const relays = this.writes(me);
    return !!this.sub && relays.length > 0 && relays.join() === this.relays.join() && this.sub.standing(relays);
  }

  /** Asks where the person writes, and follows them there if that turns out to be somewhere else. */
  private async check(me: string, kinds: number[]): Promise<Check> {
    const { client } = this;
    const { router, store } = client;
    const answered = new Set<string>();
    const asked = new Set<string>();
    const found = new Set<number>();
    for (let i = 0; i < 3; i++) {
      const relays = [...new Set([...this.writes(me), ...router.indexers, ...router.defaults])].filter((u) => !asked.has(u));
      if (!relays.length) break;
      relays.forEach((u) => asked.add(u));
      const r = await client.fetch([{ kinds: [...new Set([...kinds, Kind.RelayList])], authors: [me] }], { relays });
      r.answered.forEach((u) => answered.add(u));
      const writes = this.writes(me);
      for (const { event, url } of r.events) if (writes.includes(url)) found.add(event.kind);
    }
    const writes = this.writes(me);
    const silent = writes.filter((u) => !answered.has(u));
    // Without a relay list, someone who knows such lists has to confirm that there is none.
    const settled = !!store.replaceable(Kind.RelayList, me) || !router.indexers.length || router.indexers.some((u) => answered.has(u));
    return {
      silent,
      offline: !answered.size,
      sure: (kind) => {
        if (!store.replaceable(kind, me)) return settled && writes.length > 0 && !silent.length;
        // A copy from a connection that holds the lists, or else most of them had nothing newer than ours.
        return found.has(kind) || silent.length * 2 < writes.length;
      },
    };
  }

  /** The latest version, or undefined when there really is none. Rejects when that cannot be known. */
  async latest(kind: number, me: string): Promise<NostrEvent | undefined> {
    const { client } = this;
    const { session, store } = client;
    if (!(session.pubkey === me && session.isFresh)) {
      if (!this.current(me)) {
        const c = await this.check(me, [kind]);
        if (c.offline) throw new Error('You seem to be offline. Try again when you have a connection.');
        if (!c.sure(kind)) throw new Error(cannotTell(c.silent));
      }
      await client.settled();
    }
    return store.replaceable(kind, me);
  }

  /** The same for one of many lists of a kind, told apart by their identifier. Those are not followed live, so it always asks. */
  async latestNamed(kind: number, me: string, d: string): Promise<NostrEvent | undefined> {
    const { client } = this;
    const writes = this.writes(me);
    const r = await client.fetch([{ kinds: [kind], authors: [me], '#d': [d] }], { relays: [...new Set([...writes, ...client.router.defaults])] });
    if (!r.answered.length) throw new Error('You seem to be offline. Try again when you have a connection.');
    const silent = writes.filter((u) => !r.answered.includes(u));
    if (silent.length && silent.length * 2 >= writes.length) throw new Error(cannotTell(silent));
    await client.settled();
    return client.store.replaceable(kind, me, d);
  }

  /**
   * What another tab has just written may not have come back from a connection yet. It is only added to what we know;
   * latest() still has to be sure about the connections.
   */
  async catchUp(kind: number, me: string): Promise<void> {
    const head = await this.client.db.get<NostrEvent>(headKey(me, kind));
    if (head?.kind === kind && head.pubkey === me) this.client.store.add(head);
  }
  /** Leaves the version just written for the other tabs. */
  pass = (event: NostrEvent): Promise<void> => this.client.db.set(headKey(event.pubkey, event.kind), event);

  /** Keeps the version that is about to be replaced. These are public lists, so they may lie next to the feed. */
  async keep(old: NostrEvent): Promise<void> {
    const key = backupKey(old.pubkey, old.kind);
    const have = (await this.client.db.get<Backup[]>(key)) ?? [];
    await this.client.db.set(key, [{ event: old, replacedAt: Date.now() }, ...have.filter((b) => b.event.id !== old.id)].slice(0, KEEP));
  }
  /** Earlier versions, latest first. */
  async backups(kind: number): Promise<Backup[]> {
    const me = this.client.session.pubkey;
    return (me && (await this.client.db.get<Backup[]>(backupKey(me, kind)))) || [];
  }
}

const headKey = (pubkey: string, kind: number) => `list-head:${pubkey}:${kind}`;
const backupKey = (pubkey: string, kind: number) => `list-backup:${pubkey}:${kind}`;
const cannotTell = (silent: string[]) => {
  const names = silent.map((u) => u.replace(/^wss?:\/\//, ''));
  const who = names.length ? `${names.slice(0, 2).join(' and ')}${names.length > 2 ? ` and ${names.length - 2} more` : ''}` : 'Some of your connections';
  return `${who} did not answer, so nothing was changed. Try again in a moment. If this keeps happening, check Connections in Settings.`;
};
