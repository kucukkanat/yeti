import { createElement, use, type ComponentType } from 'react';
import type { NostrClient } from '../nostr/client.ts';
import type { TabId } from './nav.ts';

/** A screen whose code is fetched separately. Loaded in the background after start, so it normally opens at once. */
export type LazyScreen = ComponentType & { preload(): Promise<unknown> };
export function lazyScreen(load: () => Promise<{ default: ComponentType }>): LazyScreen {
  let loaded: ComponentType | undefined;
  let pending: Promise<ComponentType> | undefined;
  const preload = () =>
    (pending ??= load().then(
      (m) => (loaded = m.default),
      (e: unknown) => {
        // Allow another try, for example once back online.
        pending = undefined;
        throw e;
      },
    ));
  function Lazy() {
    // Skipping the promise once loaded avoids a frame of nothing.
    return createElement(loaded ?? use(preload()));
  }
  Lazy.preload = preload;
  return Lazy;
}

export interface Route {
  /** `/n/:id` style. Read parameters with useRoute(). */
  path: string;
  screen: ComponentType | LazyScreen;
  /** `sheet` slides up and is dismissed by dragging down. Default `push`. */
  presentation?: 'push' | 'sheet';
  /** For sheets: `auto` fits the content. Default `full`. */
  size?: 'full' | 'auto';
  /** Tab shown underneath when opened from a link outside the app. Default home. */
  tab?: TabId;
  /** Name for screen readers. */
  label: string;
}

/** Long-running work, started once someone is signed in and stopped when they sign out or switch. */
export interface Service {
  load(): Promise<{ start(ctx: { client: NostrClient; pubkey: string }): () => void }>;
}

export interface Feature {
  id: string;
  /** Root screens of the tabs this feature owns. */
  tabs?: Partial<Record<TabId, ComponentType | LazyScreen>>;
  routes: Route[];
  services?: Service[];
}
export const defineFeature = (f: Feature): Feature => f;
