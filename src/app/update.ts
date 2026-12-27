import { toast } from '../ui/Toast.tsx';
import { nav } from './navigation.ts';

/** Registers the service worker. A new version never interrupts: it starts at launch, out of sight, or when the person agrees. */
export function registerServiceWorker() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const sw = navigator.serviceWorker;
  // A notification was tapped while the app was open.
  sw.addEventListener('message', (e) => {
    const m = e.data as { type?: string; path?: unknown } | null;
    if (m?.type === 'OPEN' && typeof m.path === 'string' && m.path.startsWith('/')) nav.push(m.path);
  });
  let waiting: ServiceWorker | null = null;
  let reloading = false;
  const restart = () => {
    sw.addEventListener('controllerchange', () => {
      if (!reloading) location.reload();
      reloading = true;
    });
    waiting?.postMessage({ type: 'SKIP_WAITING' });
  };
  let touched = false;
  for (const e of ['pointerdown', 'keydown']) addEventListener(e, () => (touched = true), { once: true, capture: true });
  const ready = (next: ServiceWorker) => {
    const first = !waiting;
    waiting = next;
    // Just opened and nothing done yet: nobody has to be asked.
    if (!touched && performance.now() < 6000) return restart();
    toast('An update is ready.', { ms: 12000, action: { label: 'Restart', run: restart } });
    if (!first) return;
    // Otherwise the next time it is out of sight, unless something is being written or played.
    document.addEventListener('visibilitychange', () => {
      const busy = [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('textarea, input')].some((f) => f.value) || [...document.querySelectorAll('video')].some((v) => !v.paused);
      if (document.visibilityState === 'hidden' && !busy) restart();
    });
  };
  const register = async () => {
    const reg = await sw.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL });
    // The very first one takes over nothing, so there is nothing to restart for.
    if (reg.waiting && sw.controller) ready(reg.waiting);
    const watch = (next: ServiceWorker | null) =>
      next?.addEventListener('statechange', () => {
        if (next.state === 'installed' && sw.controller) ready(next);
      });
    watch(reg.installing);
    reg.addEventListener('updatefound', () => watch(reg.installing));
    // Registering again does not look for a new version, and browsers take their time with it.
    const look = () => void reg.update().catch(() => undefined);
    if (sw.controller) look();
    // An installed app can stay open for days.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') look();
    });
  };
  // At once when the app came from the cache. The first time, after everything the first screen needs.
  const go = () => void register().catch(() => undefined);
  if (sw.controller || document.readyState === 'complete') go();
  else addEventListener('load', go, { once: true });
}
