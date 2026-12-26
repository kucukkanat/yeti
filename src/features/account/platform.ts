import { createStore, useStore } from '@/lib/store';

interface InstallEvent extends Event {
  prompt(): Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
/** Chrome hands this out once, early, so it is caught as soon as the app starts. */
const offer = createStore<InstallEvent | null>(null);
if (typeof window !== 'undefined') {
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    offer.set(e as InstallEvent);
  });
  addEventListener('appinstalled', () => offer.set(null));
}

export type Platform = 'ios' | 'android' | 'desktop';
export function platformOf(ua: string, touchPoints: number): Platform {
  // iPads say they are Macs, but Macs have no touch screen.
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1)) return 'ios';
  return /Android/.test(ua) ? 'android' : 'desktop';
}
export const platform = () => platformOf(navigator.userAgent, navigator.maxTouchPoints);
export const installed = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

/** `prompt` exists when the browser can install by itself; otherwise explain the steps. */
export function useInstall(): { useful: boolean; prompt: (() => Promise<boolean>) | null } {
  const e = useStore(offer);
  const useful = !installed() && (platform() !== 'desktop' || !!e);
  return {
    useful,
    prompt: e
      ? async () => {
          const { outcome } = await e.prompt();
          offer.set(null);
          return outcome === 'accepted';
        }
      : null,
  };
}
