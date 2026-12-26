import { calm } from './spring.ts';
import { Mover } from './move.ts';

/** Separate from move(el), so a touch never interrupts another animation of the same element. */
const pressers = new WeakMap<Element, Mover>();
const presser = (el: HTMLElement) => {
  let m = pressers.get(el);
  if (!m) pressers.set(el, (m = new Mover(el)));
  return m;
};
const TARGET = 'button:not(:disabled), a[href], [data-press]';

/**
 * Gives everything tappable a physical press: squash on touch, spring back on release, let go when a
 * scroll or drag starts. Installed once for the whole app. Opt out with data-nopress.
 */
export function installPress(root: Document = document): () => void {
  let el: HTMLElement | null = null;
  let x = 0;
  let y = 0;
  const release = (pop: boolean) => {
    if (!el) return;
    void presser(el).to({ press: 1 }, pop ? { spring: 'bouncy', velocity: { press: 0.9 } } : { spring: 'snappy' });
    el = null;
  };
  const down = (e: PointerEvent) => {
    if (!e.isPrimary || e.button || calm()) return;
    release(false);
    const hit = (e.target as Element | null)?.closest?.<HTMLElement>(TARGET);
    if (!hit || hit.closest('[data-nopress]')) return;
    el = hit;
    x = e.clientX;
    y = e.clientY;
    // About the same number of pixels for a small button and a whole row.
    const press = Math.max(0.88, 1 - 7 / Math.max(hit.offsetWidth || 60, 60));
    void presser(hit).to({ press }, { spring: 'snappy' });
  };
  const moved = (e: PointerEvent) => {
    if (el && Math.hypot(e.clientX - x, e.clientY - y) > 9) release(false);
  };
  const up = () => release(true);
  const cancel = () => release(false);
  const o = { passive: true, capture: true };
  root.addEventListener('pointerdown', down, o);
  root.addEventListener('pointermove', moved, o);
  root.addEventListener('pointerup', up, o);
  root.addEventListener('pointercancel', cancel, o);
  return () => {
    root.removeEventListener('pointerdown', down, o);
    root.removeEventListener('pointermove', moved, o);
    root.removeEventListener('pointerup', up, o);
    root.removeEventListener('pointercancel', cancel, o);
  };
}
