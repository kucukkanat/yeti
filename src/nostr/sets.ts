import { cleanLine } from './profile.ts';
import type { NostrEvent } from './types.ts';
import { isHex64, tagValue, tagValues } from './types.ts';

/** A named list of people (NIP-51, kind 30000). */
export interface PeopleSet {
  /** Its identifier. */
  d: string;
  author: string;
  title: string;
  people: string[];
}
export const readSet = (e: NostrEvent): PeopleSet => {
  const d = tagValue(e, 'd') ?? '';
  return { d, author: e.pubkey, title: cleanLine(tagValue(e, 'title') ?? tagValue(e, 'name'), 80) || cleanLine(d, 40) || 'List', people: [...new Set(tagValues(e, 'p').filter(isHex64))] };
};
