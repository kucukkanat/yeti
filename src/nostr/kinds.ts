import { cleanLine, safeUrl } from './profile.ts';
import type { NostrEvent } from './types.ts';
import { Kind, tagValue } from './types.ts';

/** What to say about an event that is not a short note, when somebody quotes one. */
export interface Described {
  /** What it is, in plain words. */
  what: string;
  title: string;
  text: string;
  image?: string;
}
const NAMES: Record<number, string> = {
  0: 'Profile',
  3: 'List of people',
  6: 'Repost',
  7: 'Reaction',
  8: 'Badge',
  16: 'Repost',
  40: 'Public chat',
  41: 'Public chat',
  42: 'Chat message',
  1063: 'File',
  1068: 'Poll',
  1984: 'Report',
  1311: 'Chat message',
  9041: 'Fundraiser',
  9735: 'Payment',
  9802: 'Highlight',
  30000: 'List of people',
  30003: 'Bookmarks',
  30008: 'Badge',
  30009: 'Badge',
  30017: 'Shop',
  30018: 'For sale',
  30023: 'Article',
  30024: 'Article',
  30040: 'Publication',
  30041: 'Publication',
  30311: 'Live stream',
  30315: 'Status',
  30402: 'For sale',
  30617: 'Code project',
  30818: 'Wiki page',
  31922: 'Event',
  31923: 'Event',
  31924: 'Calendar',
  31990: 'App',
  32267: 'App',
  34235: 'Video',
  34236: 'Video',
  34550: 'Community',
  39089: 'Follow pack',
};
export const kindName = (kind: number) => NAMES[kind] ?? 'Something from another app';

/** Kinds that read like a note and can be shown as one: notes, pictures, videos, comments, polls. */
export const readsLikeNote = (kind: number) => kind === Kind.Note || [20, 21, 22, 1068, 1111, 1244].includes(kind);

const words = (s: string | undefined) => {
  const t = s?.trim() ?? '';
  // Data for programs is not for people.
  return /^[{[]/.test(t) ? '' : cleanLine(t.replace(/[#*_>`]+/g, ''), 240);
};
export function describeEvent(e: NostrEvent): Described {
  const image = safeUrl(tagValue(e, 'image') ?? tagValue(e, 'thumb') ?? tagValue(e, 'picture'));
  let text = words(tagValue(e, 'summary') ?? tagValue(e, 'description') ?? tagValue(e, 'about'));
  if (e.kind === 9735) {
    // The message that came with a payment is inside the request for it.
    try {
      const request = JSON.parse(tagValue(e, 'description') ?? '') as { content?: unknown };
      text = cleanLine(request.content, 240);
    } catch {
      text = '';
    }
  }
  return {
    what: kindName(e.kind),
    title: cleanLine(tagValue(e, 'title') ?? tagValue(e, 'name') ?? tagValue(e, 'subject'), 120),
    text: text || words(e.content) || words(tagValue(e, 'alt')),
    ...(image ? { image } : {}),
  };
}
