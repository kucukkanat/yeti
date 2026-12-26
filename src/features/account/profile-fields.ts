import type { NostrEvent, ProfileFields } from '@/nostr';
import { safeUrl } from '@/nostr';

/** The raw values, so that editing does not silently shorten what another app wrote. */
export function rawProfile(event: NostrEvent | undefined): Record<string, string> {
  try {
    const p: unknown = JSON.parse(event?.content ?? '{}');
    if (p && typeof p === 'object') return Object.fromEntries(Object.entries(p).filter((e): e is [string, string] => typeof e[1] === 'string'));
  } catch {
    // Start from nothing.
  }
  return {};
}

/**
 * Profiles hold two names. We show display_name first, so that is what someone edits; `name` follows
 * unless it was set to something else on purpose.
 */
export function nameFields(raw: Record<string, string>, value: string): ProfileFields {
  const v = value.trim();
  const separate = raw['name'] && raw['display_name'] && raw['name'] !== raw['display_name'];
  return separate ? { display_name: v || raw['name']! } : { display_name: v, name: v };
}

/** Adds https:// when it was left out. Null when it cannot be a web address; '' stays ''. */
export function webAddress(input: string): string | null {
  const t = input.trim();
  if (!t) return '';
  const url = safeUrl(/^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`);
  return url && new URL(url).hostname.includes('.') ? url : null;
}
export const isAddress = (t: string) => !t || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t) || /^[^\s@]+\.[a-z]{2,}$/i.test(t);
