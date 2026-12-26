import { prefs } from '../prefs.ts';

let toggle: HTMLLabelElement | undefined;

/** A light tick under the finger. Vibration on Android; on iOS a hidden system switch, where that still works. */
export function haptic(kind: 'tick' | 'success' = 'tick') {
  if (!prefs.get().haptics) return;
  if (typeof navigator.vibrate === 'function') {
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
