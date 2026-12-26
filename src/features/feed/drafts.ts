import { sealedStorage } from '@/nostr';
import { toast } from '@/ui';
import type { Named } from './mentions';

export interface Draft {
  text: string;
  named: Named;
  /** The reply it answers, when that is not the note the draft belongs to. */
  to?: string;
  at: number;
}
/** What a draft belongs to: a new note, or a reply to or quote of one. */
export const draftKey = (o: { reply?: string | undefined; quote?: string | undefined }) => `draft:${o.reply ? `r:${o.reply}` : o.quote ? `q:${o.quote}` : 'new'}`;
const KEEP = 30 * 86400000;

/** Unfinished notes, encrypted on this device like private messages. */
export const drafts = {
  async load(account: string, key: string): Promise<Draft | undefined> {
    const hit = (await sealedStorage.list<Draft>(account, key)).find((d) => d.key === key)?.value;
    return hit && Date.now() - hit.at < KEEP ? hit : undefined;
  },
  save: (account: string, key: string, d: Omit<Draft, 'at'>) => sealedStorage.put(account, key, { ...d, at: Date.now() } satisfies Draft),
  clear: (account: string, key: string) => sealedStorage.remove(account, key),
};

/** A signer on another device can take its time. The words are safe meanwhile; say what is being waited for. */
export async function signing<T>(job: Promise<T>): Promise<T> {
  let told = false;
  const t = setTimeout(() => {
    told = true;
    toast('Waiting for your signer to approve', { ms: 65000 });
  }, 1500);
  try {
    const r = await job;
    if (told) toast('Sent');
    return r;
  } finally {
    clearTimeout(t);
  }
}
