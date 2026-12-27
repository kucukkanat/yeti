/// <reference lib="webworker" />
import { setCacheNameDetails } from 'workbox-core';
import { PrecacheController, PrecacheRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { APP_NAME, STORAGE_PREFIX } from './config-static.ts';

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: { url: string; revision: string | null }[] };

// Other pages live on the same origin: our cache carries our name, and we never list or delete anyone else's.
setCacheNameDetails({ prefix: STORAGE_PREFIX });
const files = new PrecacheController();
files.addToCacheList(self.__WB_MANIFEST);
registerRoute(new PrecacheRoute(files));
// Every address below the app's folder is the same document; the router takes it from there.
registerRoute(new NavigationRoute(files.createHandlerBoundToURL('index.html')));

/** Several files at once: Workbox's own way is one after the other, which makes an update slow to arrive on a phone. */
const install = async () => {
  const cache = await caches.open(files.strategy.cacheName);
  const todo = [...files.getURLsToCacheKeys()];
  const some = async () => {
    for (let next = todo.shift(); next; next = todo.shift()) {
      const [url, key] = next;
      if (await cache.match(key)) continue;
      // An address without a hash in it may still be in the browser's cache from the version before.
      const r = await fetch(url, { cache: url === key ? 'default' : 'reload', credentials: 'same-origin' });
      if (!r.ok) throw new Error(`${r.status} ${url}`);
      await cache.put(key, r);
    }
  };
  await Promise.all(Array.from({ length: 8 }, some));
};
self.addEventListener('install', (e) => e.waitUntil(install()));
self.addEventListener('activate', (e) => void files.activate(e));

/**
 * The yeti's animations are too large to fetch before they are needed. Their address changes whenever they do, so one
 * that is here never has to be asked for again. The same goes for the letters of less common languages.
 */
const ART = `${STORAGE_PREFIX}-art`;
registerRoute(
  ({ url, sameOrigin }) => sameOrigin && url.href.startsWith(self.registration.scope) && (/\/mascot\/[\w-]+\.avif$/.test(url.pathname) || url.pathname.endsWith('.woff2')),
  async ({ request, url }) => {
    const cache = await caches.open(ART);
    const kept = await cache.match(request);
    if (kept) return kept;
    const r = await fetch(request);
    if (r.ok)
      void cache.put(request, r.clone()).then(async () => {
        for (const old of await cache.keys()) if (new URL(old.url).pathname === url.pathname && old.url !== url.href) await cache.delete(old);
      }, () => undefined);
    return r;
  },
);
self.addEventListener('activate', (e) => {
  // From versions that kept them elsewhere, in a larger format.
  e.waitUntil(
    Promise.all([
      caches.delete(`${STORAGE_PREFIX}-mascot`),
      caches.open(ART).then(async (c) => {
        for (const r of await c.keys()) if (r.url.endsWith('.webp')) await c.delete(r);
      }),
    ]),
  );
});

self.addEventListener('message', (e) => {
  if ((e.data as { type?: string } | null)?.type === 'SKIP_WAITING') void self.skipWaiting();
});

interface Push {
  title: string;
  body?: string;
  /** Inside the app, without its folder. */
  path?: string;
  tag?: string;
}
self.addEventListener('push', (e) => {
  let m: Push = { title: APP_NAME };
  try {
    m = { ...m, ...(e.data?.json() as Push) };
  } catch {
    // Browsers insist that something is shown for every push.
  }
  const { scope } = self.registration;
  e.waitUntil(
    self.registration.showNotification(m.title, { body: m.body ?? '', icon: `${scope}icon-192.png`, ...(m.tag ? { tag: m.tag } : {}), data: { path: m.path ?? '/' } }),
  );
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const { scope } = self.registration;
  const path = String((e.notification.data as { path?: unknown } | null)?.path ?? '/').replace(/^\/+/, '');
  e.waitUntil(
    self.clients.matchAll({ type: 'window' }).then(async (all) => {
      const open = all.find((c) => c.url.startsWith(scope));
      if (!open) return void (await self.clients.openWindow(scope + path));
      await open.focus();
      // The app opens it itself: a reload would lose what is being written.
      open.postMessage({ type: 'OPEN', path: `/${path}` });
    }),
  );
});
