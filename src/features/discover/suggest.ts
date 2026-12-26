import type { NostrEvent, Pack } from '@/nostr';
import { isHex64, rankPacks, tagValues } from '@/nostr';
import { fold } from './search.ts';

export { readPack, type Pack } from '@/nostr';
export interface PackTaste {
  follows: ReadonlySet<string>;
  isMuted(pubkey: string): boolean;
}
/** Packs worth a look, first the ones by or about people you already follow that still hold someone new. */
export function choosePacks(events: NostrEvent[], { follows, isMuted }: PackTaste, limit = 12): Pack[] {
  const bonus = (p: Pack) => {
    const known = p.people.filter((x) => follows.has(x)).length;
    return (follows.has(p.author) ? 6 : 0) + 2 * Math.min(3, known) - (known === p.people.length ? 30 : 0);
  };
  return rankPacks(events, { isMuted, bonus, perAuthor: 2, perSubject: 3, limit });
}

/** How many of the people you follow also follow someone. */
export function countFriends(lists: NostrEvent[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const l of lists) for (const p of new Set(tagValues(l, 'p'))) if (isHex64(p)) out.set(p, (out.get(p) ?? 0) + 1);
  return out;
}
export interface Suggestion {
  pubkey: string;
  /** People you follow who follow them. 0 when they come from a pack. */
  friends: number;
}
export function suggestPeople(friends: ReadonlyMap<string, number>, packs: Pack[], skip: (pubkey: string) => boolean, limit = 12): Suggestion[] {
  const out: Suggestion[] = [...friends]
    .filter(([p, n]) => n >= 2 && !skip(p))
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, limit)
    .map(([pubkey, n]) => ({ pubkey, friends: n }));
  // Fill up from packs, one from each in turn, so a single pack does not take over.
  const have = new Set(out.map((s) => s.pubkey));
  for (let i = 0; out.length < limit && packs.some((k) => i < k.people.length); i++)
    for (const k of packs) {
      const p = k.people[i];
      if (!p || have.has(p) || skip(p) || out.length >= limit) continue;
      have.add(p);
      out.push({ pubkey: p, friends: friends.get(p) ?? 0 });
    }
  return out;
}

export interface TopicIdea {
  tag: string;
  /** People you follow who wrote about it lately. */
  people: string[];
}
/** A start for someone who follows nobody yet. */
export const EVERGREEN = ['photography', 'bread', 'books', 'gardening', 'cycling', 'music', 'art', 'nature', 'cats', 'film', 'coffee', 'radio', 'running', 'space', 'travel'];

export function suggestTopics(notes: NostrEvent[], since: number, limit = 6): TopicIdea[] {
  const by = new Map<string, Set<string>>();
  for (const e of notes) {
    if (e.created_at < since) continue;
    const tags = new Set(tagValues(e, 't').map((t) => t.toLowerCase()));
    if (tags.size > 6) continue;
    for (const t of tags) if (/^(?!\d+$)[\p{L}\p{N}_]{2,22}$/u.test(t)) by.set(t, (by.get(t) ?? new Set()).add(e.pubkey));
  }
  const own = [...by].sort((a, b) => b[1].size - a[1].size || (a[0] < b[0] ? -1 : 1)).map(([tag, who]) => ({ tag, people: [...who] }));
  const rest = EVERGREEN.filter((t) => !by.has(t)).map((tag) => ({ tag, people: [] }));
  return [...own, ...rest].slice(0, limit);
}
/** Topics for a typed word: what exists around you first, then the word itself. */
/** True for a topic that is only here because someone typed it. */
export const isEcho = (t: TopicIdea, ideas: TopicIdea[]) => !t.people.length && !EVERGREEN.includes(t.tag) && !ideas.some((i) => i.tag === t.tag);

export function matchTopics(q: string, ideas: TopicIdea[]): TopicIdea[] {
  const word = fold(q);
  const joined = q.toLowerCase().replace(/[^\p{L}\p{N}_]/gu, '');
  const out = ideas.filter((t) => fold(t.tag).includes(word)).slice(0, 4);
  if (joined.length > 1 && q.trim().split(/\s+/).length <= 3 && !/^\d+$/.test(joined) && !out.some((t) => t.tag === joined)) out.push({ tag: joined, people: [] });
  return out;
}
