import type { NostrEvent } from '@/nostr';
import { cleanLine, isHex64, tagValue, tagValues } from '@/nostr';

export interface Pack {
  id: string;
  title: string;
  about: string;
  people: string[];
}

/**
 * Anyone can publish a pack, so first impressions need a filter: a title, a sensible number of people,
 * and only one from each author so nobody can fill the screen.
 */
export function choosePacks(events: NostrEvent[], isMuted: (pubkey: string) => boolean = () => false, limit = 12): Pack[] {
  const authors = new Set<string>();
  const out: (Pack & { score: number })[] = [];
  for (const e of [...events].sort((a, b) => b.created_at - a.created_at || (a.id < b.id ? -1 : 1))) {
    if (authors.has(e.pubkey) || isMuted(e.pubkey)) continue;
    const title = cleanLine(tagValue(e, 'title') ?? tagValue(e, 'name'), 60);
    const people = [...new Set(tagValues(e, 'p').filter(isHex64))].filter((p) => !isMuted(p));
    if (title.length < 3 || people.length < 3 || people.length > 150) continue;
    authors.add(e.pubkey);
    const about = cleanLine(tagValue(e, 'description'), 140);
    out.push({ id: e.id, title, about, people, score: (about ? 2 : 0) + (people.length <= 60 ? 1 : 0) });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, limit).map(({ score: _, ...p }) => p);
}
