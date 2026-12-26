import { Workbox } from 'workbox-window';
import { toast } from '../ui/Toast.tsx';

/** Registers the service worker. A new version never interrupts: it starts at launch, out of sight, or when the person agrees. */
export function registerServiceWorker() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const wb = new Workbox(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL });
  let reloading = false;
  const restart = () => {
    wb.addEventListener('controlling', () => {
      if (!reloading) location.reload();
      reloading = true;
    });
    wb.messageSkipWaiting();
  };
  let touched = false;
  for (const e of ['pointerdown', 'keydown']) addEventListener(e, () => (touched = true), { once: true, capture: true });
  wb.addEventListener('waiting', () => {
    // Just opened and nothing done yet: nobody has to be asked.
    if (!touched && performance.now() < 6000) return restart();
    toast('An update is ready.', { ms: 12000, action: { label: 'Restart', run: restart } });
    // Otherwise the next time it is out of sight, unless something is being written or played.
    document.addEventListener('visibilitychange', () => {
      const busy = [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('textarea, input')].some((f) => f.value) || [...document.querySelectorAll('video')].some((v) => !v.paused);
      if (document.visibilityState === 'hidden' && !busy) restart();
    });
  });
  void wb.register().catch(() => undefined);
  // An installed app can stay open for days.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void wb.update().catch(() => undefined);
  });
}
