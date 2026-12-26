import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { createStore, useStore } from '@/lib/store';
import { client, Kind, useContacts, useListsReady, useMe, useReplaceable } from '@/nostr';
import { currentInbox, type Inbox, type InboxState } from './inbox';
import { sortConversations, type Conversation, type Sorted } from './model';

const idle = createStore<InboxState>({ loaded: false, synced: false, opening: 0, problem: null, baseline: 0, conversations: new Map() });

export function useInbox(): { inbox: Inbox | null; state: InboxState } {
  const inbox = useStore(currentInbox);
  return { inbox, state: useStore(inbox?.state ?? idle) };
}

/** Lists for the Messages tab. `ready` is false until we can tell friends from strangers. */
export function useConversations(): Sorted & { ready: boolean } {
  const me = useMe() ?? '';
  const { state } = useInbox();
  const contacts = useContacts();
  const mutes = useStore(client.actions.muteVersion);
  const overlay = useStore(client.actions.overlay);
  const ready = useListsReady() && state.loaded;
  const sorted = useMemo(() => {
    void contacts;
    void mutes;
    void overlay;
    const { actions } = client;
    return sortConversations(state.conversations.values(), me, (p) => actions.isFollowing(p), actions.isMuted);
  }, [state.conversations, me, contacts, mutes, overlay]);
  return { ...sorted, ready };
}

export function useConversation(key: string): Conversation | undefined {
  const inbox = useStore(currentInbox);
  const store = inbox?.state ?? idle;
  const get = () => store.get().conversations.get(key);
  return useSyncExternalStore(store.subscribe, get, get);
}

export type Reach = 'checking' | 'yes' | 'no';
/** Whether at least one of these people can receive private messages. Being offline counts as yes: the message waits. */
export function useReach(people: string[]): { reach: Reach; check(): void } {
  const { inbox } = useInbox();
  const [answer, setAnswer] = useState<{ for: string; reach: Reach }>({ for: '', reach: 'checking' });
  const [n, setN] = useState(0);
  const id = people.join();
  const self = id === useMe();
  // Their address may arrive on its own, for example when they turn messages on.
  const address = useReplaceable(Kind.DmRelays, people[0]);
  useEffect(() => {
    if (!inbox || self) return;
    let live = true;
    void Promise.all(id.split(',').map((p) => inbox.address(p))).then((all) => {
      if (live) setAnswer({ for: id, reach: all.some((a) => a.relays || !a.sure) ? 'yes' : 'no' });
    });
    return () => {
      live = false;
    };
  }, [inbox, id, self, n, address]);
  const check = useCallback(() => {
    setAnswer({ for: '', reach: 'checking' });
    setN((x) => x + 1);
  }, []);
  return { reach: self ? 'yes' : answer.for === id ? answer.reach : 'checking', check };
}
