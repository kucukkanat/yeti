import { sealedStorage } from '@/nostr';
import type { Named } from './mentions';

export interface Draft {
  text: string;
  named: Named;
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
