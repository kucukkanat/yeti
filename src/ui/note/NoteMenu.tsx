import { APP_NAME } from '../../config-static.ts';
import { shareUrl } from '../../lib/base.ts';
import { links } from '../../lib/links.ts';
import { parseContent } from '../../nostr/content.ts';
import { useIsFollowing, useIsMuted, useMe, useProfile } from '../../nostr/hooks.ts';
import { client } from '../../nostr/instance.ts';
import type { NostrEvent } from '../../nostr/types.ts';
import { ActionSheet, type SheetAction } from '../ActionSheet.tsx';
import { haptic, move } from '../motion/index.ts';
import { useNavigate, usePresent } from '../screen-context.ts';
import { toast, toastError } from '../Toast.tsx';

/** Works at the root and under a sub-path. */
export const noteUrl = (note: NostrEvent) => shareUrl(links.note(note, client.store.seenOn(note.id)));

async function share(note: NostrEvent) {
  const url = noteUrl(note);
  if (typeof navigator.share === 'function' && matchMedia('(pointer: coarse)').matches) {
    try {
      await navigator.share({ url, title: APP_NAME });
      return;
    } catch (e) {
      // Closing the system sheet is a choice, not a failure.
      if ((e as Error).name === 'AbortError') return;
    }
  }
  await copy(url, 'Link copied');
}
async function copy(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    toast('Copying is not allowed here. Select the text instead.');
  }
}

/** Crumples every visible copy of a note, then asks for it to be deleted. The lists close the gap themselves. */
export async function removeNote(note: NostrEvent) {
  haptic('success');
  const copies = [...document.querySelectorAll<HTMLElement>(`[data-note="${note.id}"]`)].map((e) => e.closest<HTMLElement>('[data-nudge]') ?? e);
  await Promise.race([Promise.all(copies.map((el) => move(el).to({ scaleX: 0.3, scaleY: 0.12, rotate: 9, y: 24, opacity: 0 }, { spring: 'snappy' }))), new Promise((r) => setTimeout(r, 420))]);
  try {
    await client.actions.remove([note]);
    toast('Deleted');
  } catch (e) {
    copies.forEach((el) => void move(el).home({ spring: 'bouncy' }));
    toastError(e);
  }
}

export function NoteMenu({ note }: { note: NostrEvent }) {
  const me = useMe();
  const go = useNavigate();
  const present = usePresent();
  const { name } = useProfile(note.pubkey);
  const following = useIsFollowing(note.pubkey);
  const muted = useIsMuted(note.pubkey);
  const { text } = parseContent(note);
  const mine = note.pubkey === me;
  const actions: SheetAction[] = [
    { label: 'Quote', icon: 'repost', run: () => go(links.compose({ quote: note })) },
    { label: 'Share', icon: 'share', now: true, run: () => void share(note) },
  ];
  if (text) actions.push({ label: 'Copy text', icon: 'copy', now: true, run: () => void copy(text, 'Text copied') });
  if (mine)
    actions.push({
      label: 'Delete note',
      icon: 'trash',
      danger: true,
      run: () =>
        present(
          <ActionSheet title="Delete this note" message="It leaves your feed now. Other apps are asked to remove it too, but some may keep a copy." actions={[{ label: 'Delete', icon: 'trash', danger: true, run: () => void removeNote(note) }]} />,
          'Delete this note',
        ),
    });
  else {
    actions.push({
      label: following ? `Unfollow ${name}` : `Follow ${name}`,
      icon: 'person',
      run: () => void (following ? client.actions.unfollow([note.pubkey]) : client.actions.follow([note.pubkey])).then(() => toast(following ? `Unfollowed ${name}` : `Following ${name}`), toastError),
    });
    actions.push({
      label: muted ? `Unmute ${name}` : `Mute ${name}`,
      icon: 'mute',
      danger: !muted,
      run: () => {
        client.actions
          .setMuted(note.pubkey, !muted)
          .then(() => toast(muted ? `${name} is no longer muted` : `You will not see ${name} any more`, { action: { label: 'Undo', run: () => void client.actions.setMuted(note.pubkey, muted).catch(toastError) } }), toastError);
      },
    });
  }
  return <ActionSheet title="Note" actions={actions} />;
}
