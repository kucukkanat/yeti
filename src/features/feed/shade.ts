import type { TimelineItem } from '@/nostr';
import { authorColor } from '@/ui';

const colorOf = (i: TimelineItem | undefined) => i?.event && authorColor(i.event.pubkey);

/** Two people can share a colour. When their notes meet, every second one gets a shifted shade, or the cards would melt together. */
export function isShaded(items: TimelineItem[], index: number): boolean {
  const own = colorOf(items[index]);
  let run = 0;
  while (own && colorOf(items[index - run - 1]) === own) run++;
  return run % 2 === 1;
}
