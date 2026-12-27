import { links, nav } from '@/app';
import type { NostrClient } from '@/nostr/client';
import { parseEntity } from '@/nostr/entities';
import { threadRefs } from '@/nostr/threads';
import { isHex64, Kind, tagValue, type NostrEvent } from '@/nostr/types';
import { play, toast } from '@/ui';
import { ActivityFeed, currentActivity } from './activity-feed';
import { draftKey, drafts } from './drafts';
import { watchLate } from './late-watch';

/** Runs while someone is signed in: gathers activity and rescues notes that no server wanted. */
export function start({ client, pubkey }: { client: NostrClient; pubkey: string }): () => void {
  const feed = new ActivityFeed(client, pubkey);
  currentActivity.set(feed);
  void feed.start();

  const wake = watchLate();
  const handled = new Set<string>();
  const off = client.queue.deliveries.subscribe(() => {
    for (const [id, state] of Object.entries(client.queue.deliveries.get())) {
      if (state !== 'failed' || handled.has(id)) continue;
      const note = client.store.get(id);
      if (!note || note.kind !== Kind.Note || note.pubkey !== pubkey) continue;
      handled.add(id);
      void rescue(client, note);
    }
  });
  return () => {
    off();
    wake();
    feed.stop();
    if (currentActivity.get() === feed) currentActivity.set(null);
  };
}

/** Every server refused: the note leaves the feed and its words go back into the composer. */
async function rescue(client: NostrClient, note: NostrEvent) {
  const parent = threadRefs(note).parent;
  const q = tagValue(note, 'q');
  // Articles are quoted by address. Those stay in the text.
  const quoted = isHex64(q) ? q : undefined;
  const reply = parent && { id: parent.id, ...(parent.author ? { pubkey: parent.author } : {}) };
  // The quoted note is added again when the note is sent.
  const text = quoted ? note.content.replace(/\s*nostr:(?:note|nevent)1[a-z0-9]+\s*$/i, (m) => (parseEntity(m)?.type === 'event' ? '' : m)) : note.content;
  await drafts.save(note.pubkey, draftKey({ reply: reply?.id, quote: quoted }), { text, named: {} }).catch(() => undefined);
  client.store.remove(note.id);
  const open = () => nav.push(links.compose({ ...(reply ? { reply } : {}), ...(quoted ? { quote: { id: quoted } } : {}) }));
  const { tab, stack } = nav.state.get();
  if (tab === 'home' && !stack.length) {
    open();
    toast('No server accepted this note. Your text is still here.');
  } else toast('No server accepted your note', { action: { label: 'Open draft', run: open } });
  void play({ id: 'crash' });
}
