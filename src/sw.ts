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

self.addEventListener('message', (e) => {
  if ((e.data as { type?: string } | null)?.type === 'SKIP_WAITING') void self.skipWaiting();
});
