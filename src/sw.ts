/// <reference lib="webworker" />
import { setCacheNameDetails } from 'workbox-core';
import { createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { STORAGE_PREFIX } from './config-static.ts';

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: { url: string; revision: string | null }[] };

// Other pages live on the same origin: our cache carries our name, and we never list or delete anyone else's.
setCacheNameDetails({ prefix: STORAGE_PREFIX });
precacheAndRoute(self.__WB_MANIFEST);
// Every address below the app's folder is the same document; the router takes it from there.
registerRoute(new NavigationRoute(createHandlerBoundToURL('index.html')));

// The yeti and the flock are too heavy to install up front: shown from the cache once seen, refreshed quietly.
const ART = `${STORAGE_PREFIX}-art`;
registerRoute(
  ({ url, sameOrigin }) => sameOrigin && url.href.startsWith(self.registration.scope) && /\/(mascot|flock)\/[\w-]+\.webp$/.test(url.pathname),
  async ({ request, event }) => {
    const cache = await caches.open(ART);
    const kept = await cache.match(request);
    const fresh = fetch(request).then((r) => {
      if (r.ok) void cache.put(request, r.clone());
      return r;
    });
    if (!kept) return fresh;
    (event as ExtendableEvent).waitUntil(fresh.catch(() => undefined));
    return kept;
  },
);

/**
 * The yeti's animations are too large to fetch before they are needed. Kept from the first time one is
 * shown and renewed in the background, because their addresses stay the same between versions.
 */
const MASCOT = `${STORAGE_PREFIX}-mascot`;
registerRoute(
  ({ url, sameOrigin }) => sameOrigin && url.href.startsWith(`${self.registration.scope}mascot/`),
  async ({ request, event }) => {
    const cache = await caches.open(MASCOT);
    const kept = await cache.match(request);
    const fresh = fetch(request).then(async (r) => {
      if (r.ok) await cache.put(request, r.clone());
      return r;
    });
    if (!kept) return fresh;
    event.waitUntil(fresh.catch(() => undefined));
    return kept;
  },
);

self.addEventListener('message', (e) => {
  if ((e.data as { type?: string } | null)?.type === 'SKIP_WAITING') void self.skipWaiting();
});
