import { APP_NAME } from '../../config-static.ts';
import { shareUrl } from '../../lib/base.ts';
import { links } from '../../lib/links.ts';
import { parseContent } from '../../nostr/content.ts';
import { useIsFollowing, useIsListed, useIsMuted, useMe, useProfile } from '../../nostr/hooks.ts';
import { client } from '../../nostr/instance.ts';
import { threadRefs } from '../../nostr/threads.ts';
import { Kind, type NostrEvent } from '../../nostr/types.ts';
import { canTranslate } from '../../lib/translate.ts';
import { ActionSheet, type SheetAction } from '../ActionSheet.tsx';
import { haptic, move } from '../motion/index.ts';
import { useNavigate, usePresent } from '../screen-context.ts';
import { play } from '../stage.ts';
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

/** The yeti eats it: every visible copy crumples, then deleting is asked for. The lists close the gap themselves. */
export async function removeNote(note: NostrEvent) {
  haptic('success');
  void play({ id: 'eat' });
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

const sheets = () => import('./sheets.tsx');

/** Puts a note or an article on the saved list, or takes it off. */
export function save(note: NostrEvent, on: boolean) {
  haptic(on ? 'success' : 'tick');
  client.actions.setListed('save', note, on).then(
    () => toast(on ? 'Saved' : 'No longer saved', { action: { label: 'Undo', run: () => void client.actions.setListed('save', note, !on).catch(toastError) } }),
    toastError,
  );
}

export function NoteMenu({ note }: { note: NostrEvent }) {
  const me = useMe();
  const go = useNavigate();
  const present = usePresent();
  const { name } = useProfile(note.pubkey);
  const following = useIsFollowing(note.pubkey);
  const muted = useIsMuted(note.pubkey);
  const saved = useIsListed('save', note);
  const pinned = useIsListed('pin', note);
  const { text } = parseContent(note);
  const mine = note.pubkey === me;
  const actions: SheetAction[] = [
    ...(me ? [{ label: 'React with an emoji', icon: 'smile' as const, run: () => void sheets().then((m) => present(<m.ReactSheet note={note} />, 'React'), toastError) }] : []),
    { label: 'Quote', icon: 'repost', run: () => go(links.compose({ quote: note })) },
    ...(me ? [{ label: saved ? 'Remove from saved' : 'Save', icon: 'bookmark' as const, run: () => save(note, !saved) }] : []),
    { label: 'Share', icon: 'share', now: true, run: () => void share(note) },
  ];
  if (text) actions.push({ label: 'Copy text', icon: 'copy', now: true, run: () => void copy(text, 'Text copied') });
  if (text && canTranslate()) actions.push({ label: 'Translate', icon: 'translate', run: () => void sheets().then((m) => present(<m.TranslateSheet text={text} />, 'Translation'), toastError) });
  actions.push({ label: 'Who liked and reposted', icon: 'like', run: () => go(links.reactions(note)) });
  if (mine && note.kind === Kind.Note)
    actions.push({
      label: pinned ? 'Unpin from your profile' : 'Pin to your profile',
      icon: 'pin',
      run: () => void client.actions.setListed('pin', note, !pinned).then(() => toast(pinned ? 'No longer pinned' : 'Pinned to your profile'), toastError),
    });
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
          .then(() => {
            toast(muted ? `${name} is no longer muted` : `You will not see ${name} any more`, { action: { label: 'Undo', run: () => void client.actions.setMuted(note.pubkey, muted).catch(toastError) } });
            if (!muted) void play({ id: 'mute' });
          }, toastError);
      },
    });
    if (me) {
      const root = threadRefs(note).root?.id ?? note.id;
      const set = (on: boolean) => client.actions.setMutedEntry('e', root, on);
      actions.push({
        label: 'Mute this conversation',
        icon: 'mute',
        danger: true,
        run: () => void set(true).then(() => toast('You will not see this conversation any more', { action: { label: 'Undo', run: () => void set(false).catch(toastError) } }), toastError),
      });
      actions.push({ label: 'Report', icon: 'flag', danger: true, run: () => void sheets().then((m) => present(<m.ReportSheet pubkey={note.pubkey} note={note} />, 'Report'), toastError) });
    }
  }
  return <ActionSheet title="Note" actions={actions} />;
}
