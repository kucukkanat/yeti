import { prefs } from '../prefs.ts';

let sounds: Promise<{ play(kind: 'tick' | 'success'): void }> | undefined;
/** The same moments that can be felt can be heard, for people who turned that on. */
function hear(kind: 'tick' | 'success') {
  if (!prefs.get().sounds || document.hidden) return;
  sounds ??= import('./sound.ts');
  sounds.then((s) => s.play(kind)).catch(() => (sounds = undefined));
}

let toggle: HTMLLabelElement | undefined;

/** A light tick under the finger. Vibration on Android; on iOS a hidden system switch, where that still works. */
export function haptic(kind: 'tick' | 'success' = 'tick') {
  hear(kind);
  if (!prefs.get().haptics) return;
  if (typeof navigator.vibrate === 'function') {
    // Before the first touch it is refused, with a complaint in the console.
    if (navigator.userActivation?.hasBeenActive === false) return;
    navigator.vibrate(kind === 'tick' ? 8 : [10, 40, 14]);
    return;
  }
  if (!('ontouchend' in document)) return;
  if (!toggle) {
    toggle = document.createElement('label');
    toggle.setAttribute('aria-hidden', 'true');
    toggle.style.display = 'none';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.setAttribute('switch', '');
    toggle.append(input);
    document.head.append(toggle);
  }
  toggle.click();
}
