import { createStore, useStore } from '../lib/store.ts';
import type { TabId } from './nav.ts';

const badges = createStore<Partial<Record<TabId, number>>>({});

/** Marks a tab as having something unread; 0 clears it. Usually called from a feature's service. */
export function setBadge(tab: TabId, count: number) {
  badges.set((b) => (b[tab] === count ? b : { ...b, [tab]: count }));
  const total = Object.values(badges.get()).reduce((a, n) => a + n, 0);
  // Also on the Home Screen icon, where the browser allows it.
  const n = navigator as Navigator & { setAppBadge?(n: number): Promise<void>; clearAppBadge?(): Promise<void> };
  void (total ? n.setAppBadge?.(total) : n.clearAppBadge?.())?.catch(() => undefined);
}
export const useBadges = () => useStore(badges);
