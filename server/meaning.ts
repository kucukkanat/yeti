import { decode, neventEncode } from 'nostr-tools/nip19';
import type { NostrEvent } from 'nostr-tools/pure';
import type { Prefs } from './store.ts';

export type Happening = 'reply' | 'mention' | 'quote' | 'like' | 'repost';
export const PREF: Record<Happening, keyof Prefs> = { reply: 'replies', mention: 'mentions', quote: 'mentions', like: 'likes', repost: 'likes' };

const HEX64 = /^[0-9a-f]{64}$/;
export const isHex64 = (s: unknown): s is string => typeof s === 'string' && HEX64.test(s);
export const tagged = (e: Pick<NostrEvent, 'tags'>, name: string) => e.tags.flatMap((t) => (t[0] === name && t[1] ? [t[1]] : []));

/** What a note answers (NIP-10), and its author where the note says so. Same rules as src/nostr/threads.ts. */
export function parentOf(e: NostrEvent): { id: string; author?: string } | undefined {
  const tags = e.tags.filter((t) => t[0] === 'e' && isHex64(t[1]));
  const t = tags.find((x) => x[3] === 'reply') ?? tags.find((x) => x[3] === 'root') ?? tags.findLast((x) => x[3] !== 'mention');
  return t && { id: t[1]!, ...(isHex64(t[4]) ? { author: t[4] } : {}) };
}

const ENTITY = /(?:nostr:)?((?:npub|nprofile|note|nevent|naddr)1[02-9ac-hj-np-z]{20,})/gi;
function person(entity: string): string | undefined {
  try {
    const d = decode(entity.toLowerCase());
    return d.type === 'npub' ? d.data : d.type === 'nprofile' ? d.data.pubkey : undefined;
  } catch {
    return undefined;
  }
}

/** What an event that tags someone means to them. Null when it is not worth interrupting anyone. */
export function meaning(e: NostrEvent, me: string, parentAuthor?: string): Happening | null {
  if (e.pubkey === me) return null;
  if (e.kind === 7 || e.kind === 6 || e.kind === 16) {
    // Reactions tag everyone in the conversation; the author of the note comes last.
    if (tagged(e, 'p').at(-1) !== me || !tagged(e, 'e').some(isHex64) || e.content === '-') return null;
    return e.kind === 7 ? 'like' : 'repost';
  }
  if (e.kind !== 1) return null;
  const parent = parentOf(e);
  if (parent && (parent.author ?? parentAuthor) === me) return 'reply';
  if (e.tags.some((t) => t[0] === 'q' && t[3] === me)) return 'quote';
  if ([...e.content.matchAll(ENTITY)].some((m) => person(m[1]!) === me)) return 'mention';
  return null;
}

const fold = (s: string) => s.normalize('NFKC').toLowerCase();
/** The public part of a mute list (kind 10000). The private part can only be read by its owner. */
export function isMuted(e: NostrEvent, list: NostrEvent | undefined): boolean {
  if (!list) return false;
  if (tagged(list, 'p').includes(e.pubkey)) return true;
  const threads = new Set(tagged(list, 'e'));
  if (tagged(e, 'e').some((id) => threads.has(id))) return true;
  const topics = new Set(tagged(list, 't').map(fold));
  if (tagged(e, 't').some((t) => topics.has(fold(t)))) return true;
  const text = fold(e.content.slice(0, 40000));
  return tagged(list, 'word').some((w) => w.trim() && text.includes(fold(w.trim())));
}

/** One line of a note, as short as a notification needs it. */
export function excerpt(e: NostrEvent, max = 160): string {
  if (e.tags.some((t) => t[0] === 'content-warning')) return 'Sensitive content';
  const s = e.content
    .slice(0, 4000)
    .replace(/https?:\/\/\S+\.(?:jpe?g|png|gif|webp|avif|mp4|mov|webm)\S*/gi, '📎')
    .replace(ENTITY, (_, id: string) => (person(id) ? '@…' : '🔗'))
    // Control and direction characters can make a line read differently from what it says.
    .replace(/[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const letters = [...s];
  return letters.length > max ? `${letters.slice(0, max - 1).join('')}…` : s;
}

export function nameOf(profile: NostrEvent | undefined): string {
  try {
    const p = JSON.parse(profile?.content ?? '{}') as { display_name?: unknown; name?: unknown };
    for (const n of [p.display_name, p.name]) if (typeof n === 'string' && n.trim()) return excerpt({ content: n, tags: [] } as unknown as NostrEvent, 40);
  } catch {
    // No usable profile.
  }
  return 'Someone';
}

export interface Message {
  title: string;
  body: string;
  /** An address inside the app. */
  path: string;
  /** A later message with the same tag takes the place of the earlier one. */
  tag: string;
}
const VERB: Record<Happening, string> = { reply: 'replied', mention: 'mentioned you', quote: 'quoted you', like: 'liked your note', repost: 'reposted your note' };
export function message(e: NostrEvent, what: Happening, me: string, name: string, target?: NostrEvent): Message {
  const mine = what === 'like' || what === 'repost';
  const id = mine ? tagged(e, 'e').findLast(isHex64)! : e.id;
  return {
    title: `${name} ${VERB[what]}`,
    body: mine ? (target?.pubkey === me ? excerpt(target) : '') : excerpt(e),
    path: `/n/${neventEncode({ id, author: mine ? me : e.pubkey })}`,
    tag: mine ? `${what}:${id}` : id,
  };
}
/** All that can be said: who wrote and what is encrypted, as it should be. */
export const NEW_MESSAGE: Message = { title: 'New private message', body: '', path: '/messages', tag: 'messages' };
