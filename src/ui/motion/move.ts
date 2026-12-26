import { calm, onFrame, Spring, type SpringName } from './spring.ts';

/** `press` is separate from `scale`, so touch feedback never fights with another animation. */
export type MoveProp = 'x' | 'y' | 'scale' | 'scaleX' | 'scaleY' | 'rotate' | 'opacity' | 'press';
export type MoveValues = Partial<Record<MoveProp, number>>;
export interface MoveOptions {
  spring?: SpringName;
  /** Starting speed per property in units per second, for example from a finger. */
  velocity?: MoveValues;
  delay?: number;
}
const REST: Record<MoveProp, number> = { x: 0, y: 0, scale: 1, scaleX: 1, scaleY: 1, rotate: 0, opacity: 1, press: 1 };
const PRECISION: Record<MoveProp, number> = { x: 0.1, y: 0.1, scale: 0.001, scaleX: 0.001, scaleY: 0.001, rotate: 0.05, opacity: 0.004, press: 0.001 };

/** Everything currently animating one element. Get it with move(el). */
export class Mover {
  private springs = new Map<MoveProp, Spring>();
  private stop?: () => void;
  private waiting?: (finished: boolean) => void;
  private timer?: ReturnType<typeof setTimeout>;
  constructor(private readonly el: HTMLElement | SVGElement) {}

  get(p: MoveProp): number {
    return this.springs.get(p)?.value ?? REST[p];
  }
  private spring(p: MoveProp) {
    let s = this.springs.get(p);
    if (!s) this.springs.set(p, (s = new Spring(REST[p], PRECISION[p])));
    return s;
  }
  /** Jump there now and stop anything running on these properties. */
  set(values: MoveValues): this {
    for (const [p, v] of Object.entries(values)) this.spring(p as MoveProp).jump(v);
    this.write();
    return this;
  }
  /**
   * Spring towards the values from wherever the element is. Calling it again redirects mid-flight.
   * Resolves true on arrival, false when another call took over.
   */
  to(values: MoveValues, { spring = 'snappy', velocity = {}, delay = 0 }: MoveOptions = {}): Promise<boolean> {
    this.finish(false);
    clearTimeout(this.timer);
    return new Promise((resolve) => {
      this.waiting = resolve;
      const go = () => {
        const still = calm() || document.hidden;
        for (const [k, v] of Object.entries(values)) {
          const p = k as MoveProp;
          const s = this.spring(p);
          if (still && !(p === 'opacity' && !document.hidden)) s.jump(v);
          else s.to(v, p === 'opacity' && spring !== 'gentle' ? 'snappy' : spring, velocity[p] ?? s.velocity);
        }
        this.write();
        this.stop ??= onFrame((ms) => this.tick(ms));
      };
      if (delay && !calm()) this.timer = setTimeout(go, delay);
      else go();
    });
  }
  /** Back to where the layout puts it. */
  home(o?: MoveOptions): Promise<boolean> {
    return this.to(Object.fromEntries([...this.springs.keys()].map((p) => [p, REST[p]])), o);
  }
  /** Give it a shove; it comes back by itself. */
  kick(velocity: MoveValues, spring: SpringName = 'bouncy'): Promise<boolean> {
    if (calm()) return Promise.resolve(true);
    return this.to(Object.fromEntries(Object.keys(velocity).map((p) => [p, REST[p as MoveProp]])), { spring, velocity });
  }
  private tick(ms: number): boolean {
    let busy = false;
    for (const s of this.springs.values()) if (s.step(ms) && !s.settled) busy = true;
    this.write();
    if (!busy) {
      this.stop = undefined;
      this.finish(true);
    }
    return busy;
  }
  private finish(ok: boolean) {
    const w = this.waiting;
    this.waiting = undefined;
    w?.(ok);
  }
  private write() {
    const v = (p: MoveProp) => this.get(p);
    const style = this.el.style;
    const parts: string[] = [];
    if (v('x') || v('y')) parts.push(`translate3d(${v('x').toFixed(2)}px,${v('y').toFixed(2)}px,0)`);
    if (v('rotate')) parts.push(`rotate(${v('rotate').toFixed(3)}deg)`);
    const sx = v('scale') * v('scaleX');
    const sy = v('scale') * v('scaleY');
    if (sx !== 1 || sy !== 1) parts.push(`scale(${sx.toFixed(4)},${sy.toFixed(4)})`);
    // At rest the inline styles are removed, so the stylesheet is in charge again.
    if (['x', 'y', 'rotate', 'scale', 'scaleX', 'scaleY'].some((p) => this.springs.has(p as MoveProp))) style.transform = parts.join(' ');
    if (this.springs.has('opacity')) style.opacity = v('opacity') === 1 ? '' : String(Math.max(0, Math.min(1, v('opacity'))));
    if (this.springs.has('press')) style.scale = v('press') === 1 ? '' : v('press').toFixed(4);
  }
}
const movers = new WeakMap<Element, Mover>();
export function move(el: HTMLElement | SVGElement): Mover {
  let m = movers.get(el);
  if (!m) movers.set(el, (m = new Mover(el)));
  return m;
}

/** Plays an element from where something else was (or where it was itself) to where it is now. */
export function flip(el: HTMLElement, from: DOMRect, { spring = 'snappy', scale = true, velocity }: MoveOptions & { scale?: boolean } = {}): Promise<boolean> {
  const m = move(el);
  m.set({ x: 0, y: 0, scaleX: 1, scaleY: 1 });
  const now = el.getBoundingClientRect();
  if (!now.width || calm()) return Promise.resolve(true);
  const s = scale ? from.width / now.width : 1;
  // Work from the centre, which is where transforms start.
  m.set({ x: from.left + from.width / 2 - now.left - now.width / 2, y: from.top + from.height / 2 - now.top - now.height / 2, scaleX: s, scaleY: s });
  return m.to({ x: 0, y: 0, scaleX: 1, scaleY: 1 }, { spring, ...(velocity ? { velocity } : {}) });
}

/** A quick wobble for "no" or "nearly full". */
export const wobble = (el: HTMLElement) => move(el).kick({ rotate: 260 });
/** A small jump on the spot. */
export const hop = (el: HTMLElement | SVGElement, power = 1) => move(el).kick({ y: -420 * power, scaleY: 2.4 * power });
