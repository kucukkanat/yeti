import './ui/tokens.css';
import './ui/base.css';
import { createRoot } from 'react-dom/client';
import { registerServiceWorker } from './app/update.ts';
import { nav } from './app/navigation.ts';
import { navConfig } from './app/registry.ts';
import { Shell } from './app/Shell.tsx';
import { client } from './nostr/instance.ts';
import { installPress } from './ui/motion/index.ts';
import { applyPrefs, prefs } from './ui/prefs.ts';
import { toast } from './ui/Toast.tsx';
import { trackKeyboard } from './ui/viewport.ts';

/** Only the font of the current look is needed at start. */
const loadFont = (mode: string) => (mode === 'deck' ? import('@fontsource-variable/rethink-sans/wght.css') : import('@fontsource-variable/nunito/wght.css'));

async function start() {
  applyPrefs();
  void loadFont(prefs.get().feedMode);
  prefs.subscribe(() => void loadFont(prefs.get().feedMode));
  trackKeyboard();
  // Only iOS has this property. Its status bar lies on top of the app there, with white signs.
  const homeScreen = (navigator as { standalone?: boolean }).standalone === true;
  document.documentElement.toggleAttribute('data-white-clock', homeScreen);
  installPress();
  // Safari only applies :active styles when a touch listener exists.
  document.addEventListener('touchstart', () => undefined, { passive: true });

  if (import.meta.env.MODE === 'mock') await (await import('./app/mock.ts')).signInAs();
  // Reading the account and the cached feed takes a few ms and avoids a flash of empty screens.
  await Promise.race([client.start(), new Promise((r) => setTimeout(r, 400))]);
  client.queue.onfailed = (e) => {
    // Private messages say so themselves, next to the message. Notes go back into the composer.
    if (e.kind !== 1059 && e.kind !== 1) toast('That could not be sent. Check your connections in settings.');
  };
  // Accounts from before this was asked, or asked in vain. iOS decides anew, and without a question.
  if (homeScreen && client.session.pubkey) void navigator.storage?.persist?.().catch(() => false);
  nav.start(navConfig);
  createRoot(document.getElementById('root')!).render(<Shell />);
  registerServiceWorker();
}
void start();
