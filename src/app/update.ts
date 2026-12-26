import { Workbox } from 'workbox-window';
import { toast } from '../ui/Toast.tsx';

/** Registers the service worker. A new version waits until the person agrees or closes the app. */
export function registerServiceWorker() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const wb = new Workbox(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL });
  let reloading = false;
  wb.addEventListener('waiting', () => {
    toast('An update is ready.', {
      ms: 12000,
      action: {
        label: 'Restart',
        run: () => {
          wb.addEventListener('controlling', () => {
            if (!reloading) location.reload();
            reloading = true;
          });
          wb.messageSkipWaiting();
        },
      },
    });
  });
  void wb.register().catch(() => undefined);
  // An installed app can stay open for days.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void wb.update().catch(() => undefined);
  });
}
