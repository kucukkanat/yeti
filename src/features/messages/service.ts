import { nav, setBadge } from '@/app';
import type { NostrClient } from '@/nostr/client';
import { Kind } from '@/nostr/types';
import { parseContent } from '@/nostr/content';
import { play } from '@/ui';
import { forgetFiles } from './files';
import { currentInbox, Inbox } from './inbox';
import { FILE, sortConversations, unreadCount, type Conversation } from './model';
import { chatPath } from './parts';
import { Postman } from './postman';

const line = (c: Conversation) => {
  const m = c.messages.at(-1)!;
  if (m.kind === FILE) return 'Sent you a file';
  return parseContent(m).text.replace(/\s+/g, ' ').trim().slice(0, 80) || 'Sent you a message';
};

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
  const postman = new Postman(pubkey, Date.now());
  const post = () => {
    const s = inbox.state.get();
    if (!s.synced || client.listsReadyFor.get() !== pubkey) return;
    const { chats } = sortConversations(s.conversations.values(), pubkey, actions.isFollowing.bind(actions), actions.isMuted);
    const c = postman.next(chats, s.baseline, Date.now());
    if (!c) return;
    const { tab, stack } = nav.state.get();
    // Whoever is looking at their messages sees it come in.
    if (stack.at(-1)?.path.startsWith('/messages') || (!stack.length && tab === 'chats')) return;
    void play({ id: 'post', who: c.messages.at(-1)!.from, words: line(c), to: chatPath(c.key) });
  };
  const offs = [
    inbox.state.subscribe(post),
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
