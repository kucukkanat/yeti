import type { NostrEvent } from '@/nostr';

/** Where the reader is in the feed. Lives outside React because both modes write it while scrolling. */
export interface Place {
  id: string | undefined;
}

/** What a view offers to the screen around it. */
export interface FeedView {
  toTop(): void;
  /** Bring a note into view with a bit of travel. */
  flyTo(id: string): void;
  /** One note on or back, from the keyboard. */
  step(by: 1 | -1): void;
  /** A screenful on or back. */
  page(by: 1 | -1): void;
  /** The note that keyboard actions are about. */
  selected(): string | undefined;
}

/** A note posted from this device that has not landed in the feed yet. */
let landing: { id: string } | undefined;
export const expectLanding = (note: Pick<NostrEvent, 'id'>) => {
  landing = { id: note.id };
  // If the feed is not on screen there is nothing to show.
  const mine = landing;
  setTimeout(() => {
    if (landing === mine) landing = undefined;
  }, 1500);
};
export function takeLanding(id: string): boolean {
  if (landing?.id !== id) return false;
  landing = undefined;
  return true;
}
