import { useCallback, useEffect, useMemo, useSyncExternalStore, type RefObject } from 'react';
import { useStore, useStorePart } from '../lib/store.ts';
import type { Listing, MutedEntry } from './actions.ts';
import type { NoteStats } from './client.ts';
import { client } from './instance.ts';
import { parseProfile, type Profile } from './profile.ts';
import type { RelayStatuses } from './pool.ts';
import type { Delivery } from './publish-queue.ts';
import type { Account, SessionState } from './session.ts';
import { Thread, type ThreadState } from './thread.ts';
import type { Timeline, TimelineOptions, TimelineState } from './timeline.ts';
import type { Filter, NostrEvent } from './types.ts';
import { Kind } from './types.ts';

export const useSession = (): SessionState => useStore(client.session.state);
export function useAccount(): Account | null {
  const s = useSession();
  return s.accounts.find((a) => a.pubkey === s.active) ?? null;
}
/** Pubkey of the signed-in person, or null. */
export const useMe = (): string | null => useSession().active;

/**
 * Someone's address (NIP-05), once its website has confirmed that it is theirs: anyone can claim any address.
 * Undefined until then. Give the element that shows it when there may be many, so that only those in view are checked.
 */
export function useVerifiedAddress({ pubkey, address }: Pick<Profile, 'pubkey' | 'address'>, row?: RefObject<Element | null>): string | undefined {
  const known = useStorePart(client.addresses.version, () => client.addresses.verdict(pubkey, address));
  useEffect(() => {
    if (known !== undefined || !address) return;
    const el = row?.current;
    if (!el) return client.addresses.check(address);
    const o = new IntersectionObserver((x) => {
      if (!x.some((i) => i.isIntersecting)) return;
      o.disconnect();
      client.addresses.check(address);
    });
    o.observe(el);
    return () => o.disconnect();
  }, [known, address, row]);
  return known ? address : undefined;
}

/** Latest replaceable event of a person, from memory. Does not fetch; see useProfile and client.fetch. */
export function useReplaceable(kind: number, pubkey: string | null | undefined, d = ''): NostrEvent | undefined {
  const subscribe = useCallback((cb: () => void) => (pubkey ? client.watchReplaceable(kind, pubkey, cb, d) : () => undefined), [kind, pubkey, d]);
  const get = () => (pubkey ? client.store.replaceable(kind, pubkey, d) : undefined);
  return useSyncExternalStore(subscribe, get, get);
}
/** Always returns something printable; fills in when the profile arrives. */
export function useProfile(pubkey: string): Profile {
  const event = useReplaceable(Kind.Profile, pubkey);
  useEffect(() => client.needPerson(pubkey), [pubkey]);
  return parseProfile(pubkey, event);
}

export function useEvent(id: string | undefined, hints?: string[], author?: string): NostrEvent | undefined {
  const subscribe = useCallback((cb: () => void) => (id ? client.watchEvent(id, cb) : () => undefined), [id]);
  const get = () => (id ? client.store.get(id) : undefined);
  const hintKey = hints?.join(' ');
  useEffect(() => {
    if (id) client.needEvent(id, hintKey ? hintKey.split(' ') : [], author);
  }, [id, hintKey, author]);
  return useSyncExternalStore(subscribe, get, get);
}

/** Something with an address, such as an article, fetched when missing. */
export function useAddress(a: { kind: number; pubkey: string; identifier: string; relays?: string[] }): NostrEvent | undefined {
  const { kind, pubkey, identifier } = a;
  const relays = a.relays?.join(' ') ?? '';
  useEffect(() => client.needAddress({ kind, pubkey, identifier, relays: relays ? relays.split(' ') : [] }), [kind, pubkey, identifier, relays]);
  return useReplaceable(kind, pubkey, identifier);
}

export function useNoteStats(id: string): NoteStats {
  const subscribe = useCallback((cb: () => void) => client.watchStats(id, cb), [id]);
  const get = () => client.noteStats(id);
  useEffect(() => client.needStats(id), [id]);
  return useSyncExternalStore(subscribe, get, get);
}

/** False while the signed-in person's own lists are still loading: do not say "you follow nobody" yet. */
export function useListsReady(): boolean {
  const me = useMe();
  return useStore(client.listsReadyFor) === me;
}

/** False while it is not certain whether the signed-in person has this list. Do not offer to change it, or to make one, before that. */
export function useOwnKnown(kind: number): boolean {
  const event = useReplaceable(kind, useMe());
  const confirmed = useStore(client.own.confirmed);
  return !!event || confirmed.has(kind) || client.session.isFresh;
}
/** What keeps the person's own lists from loading, or null. */
export const useListsTrouble = () => useStore(client.own.trouble);

const NONE: string[] = [];
/** People someone follows. Defaults to the signed-in person. */
export function useContacts(pubkey?: string | null): string[] {
  const me = useMe();
  const who = pubkey === undefined ? me : pubkey;
  const event = useReplaceable(Kind.Contacts, who);
  useEffect(() => {
    if (who && who !== me) void client.contactLists([who]);
  }, [who, me]);
  return who && event ? client.actions.contactsOf(who) : NONE;
}
export function useIsFollowing(pubkey: string): boolean {
  const me = useMe();
  const subscribe = useCallback(
    (cb: () => void) => {
      const offs = [client.actions.overlay.subscribe(cb), ...(me ? [client.watchReplaceable(Kind.Contacts, me, cb)] : [])];
      return () => offs.forEach((off) => off());
    },
    [me],
  );
  const get = () => client.actions.overlay.get()[`follow:${pubkey}`] ?? client.actions.isFollowing(pubkey);
  return useSyncExternalStore(subscribe, get, get);
}
export function useIsMuted(pubkey: string): boolean {
  return useStorePart(client.actions.muteVersion, () => client.actions.isMuted(pubkey));
}

/** Changes when what is muted changes, for lists that ask client.actions themselves. */
export const useMuteVersion = () => useStore(client.actions.muteVersion);

/** Everything the mute list hides, in the order it was added. */
export function useMutedEntries(): MutedEntry[] {
  const version = useStore(client.actions.muteVersion);
  const event = useReplaceable(Kind.Mutes, useMe());
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => client.actions.mutedEntries(), [version, event]);
}
/** Whether a note is saved, or pinned to the profile. */
export function useIsListed(list: Listing, note: NostrEvent): boolean {
  useReplaceable(list === 'save' ? Kind.Bookmarks : Kind.Pins, useMe());
  useStore(client.actions.overlay);
  return client.actions.isListed(list, note);
}

/** For quotes and single notes: hidden for who wrote it or for what it says. */
export function useIsHidden(note: NostrEvent): boolean {
  return useStorePart(client.actions.muteVersion, () => client.actions.isHidden(note));
}

/**
 * Live chronological list. `key` names it: the same key returns the same list after navigating away
 * and back within a minute. Pass null options to wait.
 */
export function useTimeline(key: string, options: TimelineOptions | null): { timeline: Timeline | null; state: TimelineState } {
  const optionKey = options && JSON.stringify([options.filter, options.replies, options.hints]);
  // Options are compared by content, so callers do not have to memoise them.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const timeline = useMemo(() => (options ? client.timeline(key, options) : null), [key, optionKey, options?.accept]);
  useEffect(() => timeline?.retain(), [timeline]);
  const subscribe = useCallback((cb: () => void) => timeline?.state.subscribe(cb) ?? (() => undefined), [timeline]);
  const get = () => timeline?.state.get() ?? IDLE;
  return { timeline, state: useSyncExternalStore(subscribe, get, get) };
}
const IDLE: TimelineState = { items: [], newCount: 0, newAuthors: [], status: 'loading', loadingMore: false, end: false, offline: false };

export function useThread(id: string, hints?: string[], author?: string): ThreadState {
  const hintKey = hints?.join(' ') ?? '';
  const thread = useMemo(() => new Thread(client, id, hintKey ? hintKey.split(' ') : [], author), [id, hintKey, author]);
  useEffect(() => thread.start(), [thread]);
  return useStore(thread.state);
}

/** Raw live query for anything the other hooks do not cover. Newest first. */
export function useEvents(filter: Filter | null, hints?: string[]): { events: NostrEvent[]; ready: boolean } {
  const key = filter && JSON.stringify(filter);
  const near = hints?.join(' ') ?? '';
  const query = useMemo(() => {
    const f = key ? (JSON.parse(key) as Filter) : null;
    let snapshot: { events: NostrEvent[]; ready: boolean } = { events: f ? client.store.query(f) : [], ready: false };
    return {
      get: () => snapshot,
      subscribe(cb: () => void) {
        if (!f) return () => undefined;
        const update = (ready: boolean) => {
          snapshot = { events: client.store.query(f), ready };
          cb();
        };
        const unwatch = client.store.watch([f], () => update(snapshot.ready));
        void client.loadCached(f);
        const close = client.live([f], { ...(near ? { hints: near.split(' ') } : {}), onready: () => update(true) });
        return () => {
          unwatch();
          close();
        };
      },
    };
  }, [key, near]);
  return useSyncExternalStore(query.subscribe, query.get, query.get);
}

export const useRelayStatuses = (): RelayStatuses => useStore(client.pool.statuses);
/** Undefined for events that were not sent from this device in this session. */
export const useDelivery = (id: string): Delivery | undefined => useStorePart(client.queue.deliveries, (all) => all[id]);
