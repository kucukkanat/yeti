import { STORAGE_PREFIX } from '../config-static.ts';
import { createStore, useStore } from '../lib/store.ts';
import { WEAR, type Wear } from './look.ts';

export type FeedMode = 'deck' | 'perched';
export type ThemeChoice = 'system' | 'light' | 'dark';
export interface Prefs {
  feedMode: FeedMode;
  theme: ThemeChoice;
  /** Short fades instead of movement, also when the phone itself does not ask for it. */
  calmMotion: boolean;
  haptics: boolean;
  /** Soft taps and chimes. Off unless asked for. */
  sounds: boolean;
  /** What the yeti wears. */
  wear: Wear;
}

const KEY = `${STORAGE_PREFIX}:prefs`;
const read = (): Prefs => {
  const base: Prefs = { feedMode: 'deck', theme: 'system', calmMotion: false, haptics: true, sounds: false, wear: 'auto' };
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs>;
    return {
      feedMode: raw.feedMode === 'perched' ? 'perched' : base.feedMode,
      theme: raw.theme === 'light' || raw.theme === 'dark' ? raw.theme : base.theme,
      calmMotion: raw.calmMotion === true,
      haptics: raw.haptics !== false,
      sounds: raw.sounds === true,
      wear: raw.wear && WEAR.includes(raw.wear) ? raw.wear : base.wear,
    };
  } catch {
    return base;
  }
};

export const prefs = createStore<Prefs>(read());
export const setPref = <K extends keyof Prefs>(key: K, value: Prefs[K]) => prefs.set((p) => (p[key] === value ? p : { ...p, [key]: value }));
export const usePrefs = () => useStore(prefs);
export const useFeedMode = () => usePrefs().feedMode;

const dark = () => matchMedia('(prefers-color-scheme: dark)');
export const resolvedTheme = (): 'light' | 'dark' => {
  const { theme } = prefs.get();
  return theme === 'system' ? (dark().matches ? 'dark' : 'light') : theme;
};
export const reducedMotion = () => prefs.get().calmMotion || matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Puts the choices on <html>. Call once before the first render. */
export function applyPrefs() {
  const apply = () => {
    const el = document.documentElement;
    el.dataset['mode'] = prefs.get().feedMode;
    el.dataset['theme'] = resolvedTheme();
    if (prefs.get().calmMotion) el.dataset['calm'] = '';
    else delete el.dataset['calm'];
    dispatchEvent(new Event('appearance'));
  };
  prefs.subscribe(() => {
    apply();
    try {
      localStorage.setItem(KEY, JSON.stringify(prefs.get()));
    } catch {
      // Remembered until the app closes.
    }
  });
  dark().addEventListener('change', apply);
  apply();
}
