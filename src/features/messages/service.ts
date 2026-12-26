import { setBadge } from '@/app';
import type { NostrClient } from '@/nostr/client';
import { Kind } from '@/nostr/types';
import { forgetFiles } from './files';
import { currentInbox, Inbox } from './inbox';
import { sortConversations, unreadCount } from './model';

/** Runs while someone is signed in: receives private messages and keeps the number on the tab. */
export function start({ client, pubkey }: { client: NostrClient; pubkey: string }): () => void {
  const inbox = new Inbox(client, pubkey);
  currentInbox.set(inbox);
  const { actions } = client;
  const count = () => {
    // Until the contact list is known, friends would be mistaken for strangers.
    if (client.listsReadyFor.get() !== pubkey) return;
    const { conversations, baseline } = inbox.state.get();
    // Requests stay quiet: strangers do not get to put a mark on the app icon.
    const { chats } = sortConversations(conversations.values(), pubkey, actions.isFollowing.bind(actions), actions.isMuted);
    setBadge('chats', chats.filter((c) => unreadCount(c, pubkey, baseline)).length);
  };
  const offs = [
    inbox.state.subscribe(count),
    client.listsReadyFor.subscribe(count),
    actions.muteVersion.subscribe(count),
    client.watchReplaceable(Kind.Contacts, pubkey, count),
  ];
  void inbox.start();
  return () => {
    offs.forEach((f) => f());
    setBadge('chats', 0);
    if (currentInbox.get() === inbox) currentInbox.set(null);
    forgetFiles();
    void inbox.stop();
  };
}
