import { shortNpub } from './entities.ts';
import type { NostrEvent } from './types.ts';

export interface Profile {
  pubkey: string;
  /** Always something printable: display name, name, or a short id. */
  name: string;
  /** False when the person has published no name. */
  named: boolean;
  about: string;
  picture?: string;
  banner?: string;
  /** Claimed NIP-05 address. Not checked here. */
  address?: string;
  website?: string;
}

/** Only http(s) URLs may leave an event and become an href or src. */
export function safeUrl(input: unknown): string | undefined {
  if (typeof input !== 'string' || input.length > 2000) return undefined;
  try {
    const u = new URL(input.trim());
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : undefined;
  } catch {
    return undefined;
  }
}

/** Removes control and direction-override characters that let one name pose as another, and collapses space. */
export const cleanLine = (v: unknown, max: number) =>
  typeof v === 'string'
    ? v
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max)
    : '';

const cache = new WeakMap<NostrEvent, Profile>();
const blanks = new Map<string, Profile>();

export function parseProfile(pubkey: string, event: NostrEvent | undefined): Profile {
  if (!event) {
    let b = blanks.get(pubkey);
    if (!b) {
      if (blanks.size > 5000) blanks.clear();
      blanks.set(pubkey, (b = { pubkey, name: shortNpub(pubkey), named: false, about: '' }));
    }
    return b;
  }
  const hit = cache.get(event);
  if (hit) return hit;
  let raw: Record<string, unknown> = {};
  try {
    const p: unknown = JSON.parse(event.content);
    if (p && typeof p === 'object') raw = p as Record<string, unknown>;
  } catch {
    // Unreadable profile: show the short id.
  }
  // Custom emoji in names would need pictures; without them only their codes are left.
  const codes = new Set(event.tags.flatMap((t) => (t[0] === 'emoji' && t[1] ? [t[1]] : [])));
  const plain = (v: unknown) => (typeof v === 'string' && codes.size ? v.replace(/:([\w-]+):/g, (m, c: string) => (codes.has(c) ? '' : m)) : v);
  const name = cleanLine(plain(raw['display_name']), 60) || cleanLine(plain(raw['name']), 60);
  const address = cleanLine(raw['nip05'], 100).replace(/^_@/, '');
  const picture = safeUrl(raw['picture']);
  const banner = safeUrl(raw['banner']);
  const website = safeUrl(raw['website']);
  const profile: Profile = {
    pubkey,
    name: name || shortNpub(pubkey),
    named: !!name,
    about: typeof raw['about'] === 'string' ? raw['about'].slice(0, 2000).trim() : '',
    ...(picture ? { picture } : {}),
    ...(banner ? { banner } : {}),
    ...(address ? { address } : {}),
    ...(website ? { website } : {}),
  };
  cache.set(event, profile);
  return profile;
}
