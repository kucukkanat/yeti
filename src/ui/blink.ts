import { calm } from './motion/spring.ts';

/**
 * The flock blinks. One timer for everyone, set for whoever is next, instead of an animation each: those keep the
 * screen drawing sixty times a second for eyes that are open nearly all of the time.
 */
interface Eyes {
  every: number;
  next: number;
  shut: boolean;
}
const awake = new Map<Element, Eyes>();
const SHUT = 0.03;
let timer: ReturnType<typeof setTimeout> | undefined;

function plan() {
  clearTimeout(timer);
  timer = undefined;
  if (!awake.size || document.hidden) return;
  const soonest = Math.min(...[...awake.values()].map((e) => e.next));
  timer = setTimeout(tick, Math.max(16, soonest - performance.now()));
}
function tick() {
  const now = performance.now();
  for (const [el, e] of awake) {
    if (e.next > now) continue;
    const seen = !calm() && (el as HTMLElement & { checkVisibility?(o: object): boolean }).checkVisibility?.({ visibilityProperty: true }) !== false;
    e.shut = !e.shut && seen;
    el.toggleAttribute('data-shut', e.shut);
    e.next = now + (e.shut ? e.every * SHUT : e.every * (1 - SHUT));
  }
  plan();
}
let watcher: IntersectionObserver | undefined;
const rhythm = new WeakMap<Element, { every: number; phase: number }>();

/** Blinks every `every` ms while in view. `phase` from 0 to 1 is where in that time it starts. */
export function blink(el: Element, every: number, phase: number): () => void {
  if (typeof IntersectionObserver === 'undefined') return () => undefined;
  if (!watcher) {
    watcher = new IntersectionObserver((all) => {
      for (const { target, isIntersecting } of all) {
        const r = rhythm.get(target);
        if (isIntersecting && r) awake.set(target, { every: r.every, next: performance.now() + r.every * (1 - r.phase), shut: false });
        else awake.delete(target);
        target.removeAttribute('data-shut');
      }
      plan();
    });
    document.addEventListener('visibilitychange', plan);
  }
  rhythm.set(el, { every, phase });
  watcher.observe(el);
  return () => {
    watcher?.unobserve(el);
    awake.delete(el);
    plan();
  };
}
