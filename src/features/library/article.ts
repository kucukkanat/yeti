import { cleanLine, safeUrl, tagValue, type NostrEvent } from '@/nostr';

export interface Article {
  event: NostrEvent;
  identifier: string;
  title: string;
  summary: string;
  image?: string;
  /** First published, in seconds. The event itself is dated by its last change. */
  at: number;
  minutes: number;
}
const cache = new WeakMap<NostrEvent, Article>();

/** NIP-23 */
export function readArticle(event: NostrEvent): Article {
  const hit = cache.get(event);
  if (hit) return hit;
  const image = safeUrl(tagValue(event, 'image'));
  const published = Number(tagValue(event, 'published_at'));
  const at = Number.isInteger(published) && published > 0 && published <= event.created_at ? published : event.created_at;
  const out: Article = {
    event,
    identifier: tagValue(event, 'd') ?? '',
    title: cleanLine(tagValue(event, 'title'), 200) || 'Untitled',
    summary: cleanLine(tagValue(event, 'summary'), 300),
    ...(image ? { image } : {}),
    at,
    minutes: Math.max(1, Math.round(event.content.length / 1200)),
  };
  cache.set(event, out);
  return out;
}
