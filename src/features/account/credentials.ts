import { parseEntity } from '@/nostr';
import { findBackup } from './backup.ts';
import { looksLikeWords } from './words.ts';

export type Credential = { type: 'empty' | 'key' | 'bunker' | 'public' | 'invite' | 'words' | 'unknown' } | { type: 'backup'; encrypted: string };

/** Works out what someone pasted, so there is one field instead of a menu. */
export function classify(input: string): Credential {
  const t = input.trim();
  if (!t) return { type: 'empty' };
  const encrypted = findBackup(t);
  if (encrypted) return { type: 'backup', encrypted };
  if (/^bunker:\/\//i.test(t)) return { type: 'bunker' };
  if (/^nostrconnect:\/\//i.test(t)) return { type: 'invite' };
  if (/^(nostr:)?nsec1[02-9ac-hj-np-z]+$/i.test(t) || /^[0-9a-f]{64}$/i.test(t)) return { type: 'key' };
  if (parseEntity(t)?.type === 'profile') return { type: 'public' };
  if (looksLikeWords(t)) return { type: 'words' };
  return { type: 'unknown' };
}
/** What to say about things that cannot be signed in with. */
export const PROBLEM: Partial<Record<Credential['type'], string>> = {
  public: 'That is a public address. To sign in you need the account key, which starts with nsec1.',
  invite: 'That link is for a signer app. Open it there, or choose "Use a signer app" below.',
  unknown: 'That does not look like an account key or a backup. Check that you copied all of it.',
};
