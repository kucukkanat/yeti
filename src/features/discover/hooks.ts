import { useEffect, useMemo, useState } from 'react';
import { SEARCH_RELAYS } from '@/config';
import { useStore } from '@/lib/store';
import { nowSeconds } from '@/lib/time';
import { client, Kind, loadPacks, useContacts, useListsReady, useMe, type Filter, type NostrEvent } from '@/nostr';
import { useScreen } from '@/ui';
import { askRelays, lookUpAddress, pickNotes, ranked, rankPeople, readQuery, warmUp, type Lookup, type Query } from './search.ts';
import { choosePacks, countFriends, isEcho, matchTopics, suggestPeople, suggestTopics, type Pack, type Suggestion, type TopicIdea } from './suggest.ts';

/** Reads the store now and after every change to it, without asking relays. */
function useStored(filter: Filter | null): NostrEvent[] {
  const key = filter && JSON.stringify(filter);
  const [found, setFound] = useState<{ key: string | null; events: NostrEvent[] }>({ key: null, events: [] });
  useEffect(() => {
    if (!key) return;
    const f = JSON.parse(key) as Filter;
    const read = () => setFound({ key, events: client.store.query(f) });
    read();
    return client.store.watch([f], read);
  }, [key]);
  return found.key === key ? found.events : NONE;
}
const NONE: NostrEvent[] = [];

/** "Followed by" counts, from the lists of some of the people you follow. The lists are large and change little. */
function useFriends(): Map<string, number> {
  const contacts = useContacts();
  const some = useMemo(() => contacts.slice(0, 30), [contacts]);
  // Not while the screen is only there underneath another one.
  const { active } = useScreen();
  useEffect(() => {
    if (active) void client.contactLists(some);
  }, [some, active]);
  const events = useStored(some.length ? { kinds: [Kind.Contacts], authors: some } : null);
  return useMemo(() => countFriends(events), [events]);
}

export interface Ideas {
  packs: Pack[];
  topics: TopicIdea[];
  people: Suggestion[];
  friends: ReadonlyMap<string, number>;
  ready: boolean;
}
/** What Discover shows before anyone types. The lists settle once loaded: following someone does not make them jump. */
export function useIdeas(): Ideas {
  const me = useMe();
  const contacts = useContacts();
  const listsReady = useListsReady();
  const muted = useStore(client.actions.muteVersion);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let on = true;
    void loadPacks(client).then(() => on && setReady(true));
    return () => {
      on = false;
    };
  }, []);
  const events = useStored(PACKS);
  const friends = useFriends();
  // Whoever was followed when the screen opened. Later taps keep their row, with a changed button.
  const [initial, setInitial] = useState<{ me: string | null; follows: ReadonlySet<string> } | null>(null);
  if (listsReady && initial?.me !== me) setInitial({ me, follows: new Set(contacts) });
  const follows = initial?.follows ?? NOBODY;
  // Their recent notes say which topics are alive around you. Asked for once, not kept open.
  const [read, setRead] = useState(0);
  useEffect(() => {
    if (!follows.size) return;
    let on = true;
    const filter = { kinds: [Kind.Note], authors: [...follows], since: nowSeconds() - 14 * 86400, limit: 100 };
    const seen = () => on && setRead((n) => n + 1);
    void client.loadCached(filter).then(seen);
    void client.fetch([filter]).then(seen);
    return () => {
      on = false;
    };
  }, [follows]);

  return useMemo(() => {
    void [muted, read];
    const { isMuted } = client.actions;
    const packs = choosePacks(events, { follows, isMuted });
    const known = client.store.query({ kinds: [Kind.Note], authors: [...follows] });
    return {
      packs,
      friends,
      people: suggestPeople(friends, packs, (p) => p === me || follows.has(p) || isMuted(p)),
      topics: suggestTopics(known, nowSeconds() - 14 * 86400),
      ready: listsReady && ready,
    };
  }, [events, friends, follows, me, muted, read, listsReady, ready]);
}
const PACKS: Filter = { kinds: [Kind.FollowPack] };
const NOBODY: ReadonlySet<string> = new Set();

const NO_RANK = { rank: new Map<string, number>(), trusted: new Map<string, number>() };

export interface Results {
  query: Query;
  people: string[];
  notes: NostrEvent[];
  topics: TopicIdea[];
  /** The typed word itself, when it is no topic we know of. Can be opened, but is not a result. */
  echo?: string;
  lookup?: Lookup;
  /** 'local' means no search relay answered, so only this device was searched. */
  status: 'searching' | 'done' | 'local';
}

/** Answers from this device at once, from search relays a moment later. */
export function useSearch(input: string, ideas: Pick<Ideas, 'topics' | 'friends'>): Results {
  const query = useMemo(() => readQuery(input), [input]);
  const text = query.type === 'text' || query.type === 'address' ? query.text : query.type === 'topic' ? query.tag : '';
  const address = query.type === 'address' ? query.address : '';
  const contacts = useContacts();
  const follows = useMemo(() => new Set(contacts), [contacts]);
  const [remote, setRemote] = useState<{ text: string; status: Results['status']; rank: ReadonlyMap<string, number>; trusted: ReadonlyMap<string, number> }>({ text: '', status: 'searching', rank: new Map(), trusted: new Map() });
  const [lookup, setLookup] = useState<{ address: string; result: Lookup }>();
  /** Bumps when something new may match. */
  const [version, setVersion] = useState(0);

  const typing = text !== '';
  useEffect(() => {
    if (typing) void warmUp(client).then(() => setVersion((v) => v + 1));
  }, [typing]);
  useEffect(() => {
    if (text.length < 2) return;
    const rank = new Map<string, number>();
    const trusted = new Map<string, number>();
    let run: ReturnType<typeof askRelays> | undefined;
    let tick: ReturnType<typeof setTimeout> | undefined;
    const wait = setTimeout(() => {
      setRemote({ text, status: 'searching', rank, trusted });
      run = askRelays(client, SEARCH_RELAYS, text, (e, at, url) => {
        if (e.kind === Kind.Profile) {
          const list = ranked(url) ? trusted : rank;
          list.set(e.pubkey, Math.min(at, list.get(e.pubkey) ?? Infinity));
        }
        // Results trickle in; show them in a few steps rather than one by one.
        tick ??= setTimeout(() => {
          tick = undefined;
          setVersion((v) => v + 1);
        }, 120);
      });
      let on = true;
      const { stop } = run;
      run.stop = () => {
        on = false;
        stop();
      };
      void run.done.then(({ answered }) => on && setRemote({ text, status: answered ? 'done' : 'local', rank: new Map(rank), trusted: new Map(trusted) }));
    }, 260);
    return () => {
      clearTimeout(wait);
      clearTimeout(tick);
      run?.stop();
    };
  }, [text]);
  useEffect(() => {
    if (!address) return;
    let on = true;
    const t = setTimeout(() => void lookUpAddress(address).then((result) => on && setLookup({ address, result })), 350);
    return () => {
      on = false;
      clearTimeout(t);
    };
  }, [address]);

  const status = text.length < 2 ? 'done' : remote.text === text ? remote.status : 'searching';
  // Answers about addresses arrive one by one, and move people up and down. Once a finger is on the list it stays put.
  const checked = useStore(client.addresses.version);
  const muted = useStore(client.actions.muteVersion);
  const [held, setHeld] = useState<{ text: string; checked: number; follows: ReadonlySet<string> }>();
  useEffect(() => {
    const hold = () => setHeld((h) => (h?.text === text ? h : { text, checked: client.addresses.version.get(), follows }));
    addEventListener('pointerdown', hold, { passive: true });
    return () => removeEventListener('pointerdown', hold);
  }, [text, follows]);
  const verdicts = held?.text === text ? held.checked : checked;
  const followed = held?.text === text ? held.follows : follows;
  const found = useMemo(() => {
    void [version, verdicts, muted];
    if (!text) return { people: [], notes: [] };
    const { isMuted, isHidden } = client.actions;
    const { rank, trusted } = remote.text === text ? remote : NO_RANK;
    return {
      people: rankPeople(client.store.query({ kinds: [Kind.Profile] }), text, { follows: followed, friends: ideas.friends, remote: rank, trusted, verdict: (p, a) => client.addresses.verdict(p, a) }).filter((p) => !isMuted(p)),
      notes: text.length < 2 ? [] : pickNotes(client.store.query({ kinds: [Kind.Note] }), text, isHidden),
    };
  }, [text, version, verdicts, muted, remote, followed, ideas.friends]);
  const matches = text ? matchTopics(text, ideas.topics) : [];
  const echo = query.type === 'topic' ? undefined : matches.find((t) => isEcho(t, ideas.topics))?.tag;
  return {
    query,
    ...found,
    topics: matches.filter((t) => t.tag !== echo),
    ...(echo ? { echo } : {}),
    ...(lookup && lookup.address === address ? { lookup: lookup.result } : {}),
    status,
  };
}
