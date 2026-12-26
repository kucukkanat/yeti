import { safeUrl } from './profile.ts';
import type { NostrEvent } from './types.ts';

export interface Reaction {
  /** The emoji itself, or the code of a picture. */
  text: string;
  /** The picture of a custom emoji (NIP-30). */
  url?: string;
}

const PICTURE = /\p{Extended_Pictographic}|\p{Regional_Indicator}{2}|\u20e3/u;
const words = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : undefined;

/** Exactly one emoji, however many parts it is made of. */
export function isEmoji(text: string): boolean {
  if (!text || text.length > 40 || !PICTURE.test(text)) return false;
  return words ? [...words.segment(text)].length === 1 : [...text].length <= 8;
}

/** What someone reacted with, or null for a plain heart. Other apps also put words there; those count as a heart. */
export function readReaction(e: Pick<NostrEvent, 'content' | 'tags'>): Reaction | null {
  const text = e.content.trim();
  if (/^\u2764\ufe0f?$/.test(text)) return null;
  const code = /^:([\w-]{1,40}):$/.exec(text)?.[1];
  if (code) {
    const url = safeUrl(e.tags.find((t) => t[0] === 'emoji' && t[1] === code)?.[2]);
    return url ? { text, url } : null;
  }
  return isEmoji(text) ? { text } : null;
}
