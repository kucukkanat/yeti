import { reducedMotion } from '../prefs.ts';

/**
 * Named springs. Pick by feel, never by numbers in a feature:
 * snappy settles without overshoot, bouncy is playful, gentle is for large quiet moves, heavy lands with weight.
 */
export const SPRINGS = {
  snappy: { stiffness: 520, damping: 40 },
  bouncy: { stiffness: 460, damping: 17 },
  gentle: { stiffness: 170, damping: 25 },
  heavy: { stiffness: 230, damping: 19 },
} as const;
export type SpringName = keyof typeof SPRINGS;

/** One value on its way to a target. Independent of the DOM, so it can be tested. */
export class Spring {
  velocity = 0;
  target: number;
  private config: { stiffness: number; damping: number } = SPRINGS.snappy;
  constructor(
    public value: number,
    /** How close counts as arrived. */
    private readonly rest = 0.001,
  ) {
    this.target = value;
  }
  /** Keeps the current speed unless given one (units per second), so it can be redirected at any time. */
  to(target: number, spring: SpringName = 'snappy', velocity = this.velocity) {
    this.target = target;
    this.velocity = velocity;
    this.config = SPRINGS[spring];
  }
  jump(value: number) {
    this.value = this.target = value;
    this.velocity = 0;
  }
  get settled() {
    return this.value === this.target && this.velocity === 0;
  }
  /** Advances by `ms`. Small fixed steps keep it stable when frames are dropped. */
  step(ms: number): boolean {
    if (this.settled) return false;
    for (let left = Math.min(ms, 64) / 1000; left > 0; left -= 0.004) {
      const dt = Math.min(left, 0.004);
      this.velocity += (this.config.stiffness * (this.target - this.value) - this.config.damping * this.velocity) * dt;
      this.value += this.velocity * dt;
    }
    if (Math.abs(this.target - this.value) < this.rest && Math.abs(this.velocity) < this.rest * 30) this.jump(this.target);
    return true;
  }
}

/** Return false when finished. */
type Tick = (ms: number) => boolean;
const ticks = new Set<Tick>();
let last = 0;
let frame = 0;
function loop(now: number) {
  const ms = last ? now - last : 16;
  last = now;
  for (const t of [...ticks]) if (!t(ms)) ticks.delete(t);
  frame = ticks.size ? requestAnimationFrame(loop) : 0;
  if (!frame) last = 0;
}
/** The one animation loop of the app. Runs only while something moves. */
export function onFrame(t: Tick): () => void {
  ticks.add(t);
  frame ||= requestAnimationFrame(loop);
  return () => ticks.delete(t);
}

/** True when movement should be replaced by a short fade: the system setting or Calm motion in settings. */
export const calm = reducedMotion;
