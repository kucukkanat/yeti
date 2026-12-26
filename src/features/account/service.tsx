import { nav } from '@/app';
import { Kind, type Account, type NostrClient } from '@/nostr';
import { BackupPrompt } from './BackupPrompt.tsx';
import { keepPush } from './push.ts';

const DAY = 86400_000;
export interface Reminder {
  /** Times shown so far. */
  shown: number;
  /** Milliseconds. */
  last: number;
}
/** Waits until there is something to lose, then asks less and less often: after 3, 7, 14 and 30 days. */
export function shouldRemind(account: Pick<Account, 'kind' | 'backedUp' | 'createdAt'> | null, ownNotes: number, r: Reminder | undefined, now: number): boolean {
  if (!account || account.kind !== 'local' || account.backedUp) return false;
  if (!r) return now - account.createdAt > DAY || ownNotes >= 3;
  return now - r.last > [3, 7, 14, 30][Math.min(r.shown, 4) - 1]! * DAY;
}

export function start({ client, pubkey }: { client: NostrClient; pubkey: string }): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const key = `backup-reminder:${pubkey}`;
  const consider = async () => {
    const r = await client.db.get<Reminder>(key);
    const own = client.store.query({ kinds: [Kind.Note], authors: [pubkey] }).length;
    if (!shouldRemind(client.session.account, own, r, Date.now())) return;
    // Never over something else, and never while typing.
    if (nav.state.get().stack.length || document.visibilityState !== 'visible' || document.querySelector('[data-keyboard]')) return;
    await client.db.set(key, { shown: (r?.shown ?? 0) + 1, last: Date.now() } satisfies Reminder);
    nav.present(<BackupPrompt />, 'Backup');
  };
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void consider().catch(() => undefined), 4000);
  };
  const visible = () => {
    if (document.visibilityState === 'visible') later();
  };
  // Closing a screen is a natural pause; so is coming back to the app.
  const off = nav.state.subscribe(() => {
    if (!nav.state.get().stack.length) later();
    else clearTimeout(timer);
  });
  document.addEventListener('visibilitychange', visible);
  later();
  const push = setTimeout(() => void keepPush(client, pubkey).catch(() => undefined), 8000);
  return () => {
    clearTimeout(push);
    clearTimeout(timer);
    off();
    document.removeEventListener('visibilitychange', visible);
  };
}
