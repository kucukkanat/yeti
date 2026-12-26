import { takeOff, type Flight } from './hero.ts';
import { reducedMotion } from './prefs.ts';

const CURVE = 'cubic-bezier(.32,.72,0,1)';
const DURATION = 420;
/** Starting slope of CURVE: how much faster than average it leaves. */
const SLOPE = 0.72 / 0.32;
/** How far the screen underneath travels, as a share of its width. */
const PARALLAX = 0.28;

/** Picks a duration so the animation starts at the speed the finger left with. */
export function durationFor(distance: number, velocity: number): number {
  if (velocity <= 0) return DURATION;
  return Math.max(140, Math.min(DURATION, (SLOPE * distance) / velocity));
}

/** Which slide last moved an element. A slide that finishes must not touch what another has since taken over. */
const owners = new WeakMap<HTMLElement, Slide>();

/**
 * Moves one layer in or out, together with what is underneath. Uses CSS transitions, which run on the
 * compositor and pick up from wherever they are when interrupted or reversed.
 */
export class Slide {
  private timer?: ReturnType<typeof setTimeout>;
  private target = 0;
  private next = 0;
  /** What the two screens have in common, on its way between them. */
  private flight: Flight | null = null;
  running = false;

  constructor(
    readonly el: HTMLElement,
    readonly axis: 'x' | 'y',
    /** Resolved at use time: the layer below may change. */
    private readonly below: () => HTMLElement | null,
    private readonly scrim: () => HTMLElement | null,
  ) {}

  private get size() {
    return (this.axis === 'x' ? this.el.offsetWidth : this.el.offsetHeight) || 1;
  }
  /** Current offset in px, also in the middle of a transition. */
  read(): number {
    const t = getComputedStyle(this.el).transform;
    if (!t || t === 'none') return 0;
    const m = new DOMMatrixReadOnly(t);
    return this.axis === 'x' ? m.m41 : m.m42;
  }
  private lift(opening = false) {
    const below = this.axis === 'x' && !this.flight && !reducedMotion() ? this.below() : null;
    if (!below) return;
    try {
      this.flight = takeOff(this.el, below, opening);
    } catch {
      // Decoration. The screen itself still has to move.
    }
  }
  private land() {
    this.flight?.land();
    this.flight = null;
  }
  private write(px: number) {
    const size = this.size;
    const p = Math.max(0, Math.min(1, px / size));
    this.el.style.transform = px <= 0 ? 'none' : this.axis === 'x' ? `translate3d(${px}px,0,0)` : `translate3d(0,${px}px,0)`;
    const below = this.below();
    if (below && this.axis === 'x') below.style.transform = p >= 1 ? 'none' : `translate3d(${-PARALLAX * (1 - p) * 100}%,0,0)`;
    const scrim = this.scrim();
    if (scrim) scrim.style.opacity = String(1 - p);
    this.flight?.write(p);
  }
  private transition(value: string, onlyMine = false) {
    const apply = (el: HTMLElement | null, property: string) => {
      if (!el || (onlyMine && owners.get(el) !== this)) return;
      owners.set(el, this);
      el.style.transition = value && `${property} ${value}`;
    };
    apply(this.el, 'transform');
    if (this.axis === 'x') apply(this.below(), 'transform');
    apply(this.scrim(), 'opacity');
    this.flight?.transition(value);
  }

  /** Start off-screen and slide in. */
  enter() {
    const away = this.away;
    this.set(away);
    const go = () => {
      this.lift(true);
      this.write(away);
      this.open();
    };
    if (document.hidden) return go();
    // Building a screen takes its own frame, and measuring and moving it the next one.
    this.running = true;
    this.next = requestAnimationFrame(go);
  }
  /** In place at once, for the first render and for deep links. */
  settle() {
    this.set(0);
    const below = this.below();
    if (below && this.axis === 'x') below.style.visibility = 'hidden';
  }
  /** Gone at once, with whatever was underneath back in place. */
  drop() {
    this.land();
    this.set(this.away);
  }
  private get away() {
    // A dialog in the middle of a wide screen has further to go than its own height.
    return this.axis === 'x' ? this.size : ((this.el.offsetParent as HTMLElement | null)?.offsetHeight ?? this.size + this.el.offsetTop) - this.el.offsetTop + 40;
  }

  /** Jump, no animation. */
  set(px: number) {
    cancelAnimationFrame(this.next);
    clearTimeout(this.timer);
    this.running = false;
    this.show();
    this.transition('');
    this.write(px);
  }
  private show() {
    this.el.style.visibility = '';
    const below = this.below();
    if (below) below.style.visibility = '';
  }
  /** Freeze a running animation where it is and return the offset. */
  hold(): number {
    const px = this.read();
    this.lift();
    if (this.running) {
      this.set(px);
      this.running = false;
    }
    return px;
  }
  open(velocity = 0, done?: () => void) {
    this.run(0, velocity, () => {
      // Fully covered: stop painting what is underneath.
      const below = this.below();
      if (below && this.axis === 'x' && owners.get(below) === this) below.style.visibility = 'hidden';
      done?.();
    });
  }
  close(velocity = 0, done?: () => void) {
    this.run(this.away, velocity, done);
  }
  /** Continue to where it was heading before hold(). */
  resume(done?: () => void) {
    if (this.target === 0) this.open(0, done);
    else this.close(0, done);
  }
  private run(to: number, velocity: number, done?: () => void) {
    cancelAnimationFrame(this.next);
    clearTimeout(this.timer);
    this.target = to;
    this.show();
    this.lift();
    const from = this.read();
    // Already there, for example when caught in its last moment: nothing to wait for.
    const ms = reducedMotion() || Math.abs(to - from) < 0.5 ? 0 : durationFor(Math.abs(to - from), velocity);
    // Flush styles so a layer that was just placed off-screen animates from there.
    void this.el.offsetWidth;
    this.transition(ms ? `${ms}ms ${CURVE}` : '');
    this.write(to);
    this.running = ms > 0;
    const end = () => {
      this.running = false;
      this.transition('', true);
      this.land();
      done?.();
    };
    if (ms) this.timer = setTimeout(end, ms + 16);
    else end();
  }
  dispose() {
    cancelAnimationFrame(this.next);
    this.land();
    clearTimeout(this.timer);
  }
}
