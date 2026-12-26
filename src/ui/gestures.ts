/** Pointer tracking for drags that move something directly, without React renders. */
export interface DragHandlers {
  /** Decide on pointer down whether this gesture may begin. */
  canStart?(e: PointerEvent): boolean;
  /** Finger is down and nothing has been decided yet. Use it to catch a running animation. */
  onhold?(): void;
  onstart(): void;
  /** Distance along the axis since the drag was recognised, and speed in px per ms. */
  onmove(distance: number): void;
  onend(distance: number, velocity: number): void;
  /** The finger left without a drag. */
  onrelease?(): void;
}
export interface DragOptions {
  axis: 'x' | 'y';
  /** 1 only right/down, -1 only left/up, 0 both. */
  direction?: 1 | -1 | 0;
  /** Mouse drags select text on desktop, so they are ignored unless asked for. */
  mouse?: boolean;
}

/** Speed over the last moments of a drag, so a pause before release counts as standing still. */
export class Velocity {
  private samples: [number, number][] = [];
  add(position: number, time: number) {
    this.samples.push([position, time]);
    while (this.samples.length > 2 && time - this.samples[0]![1] > 90) this.samples.shift();
  }
  at(time: number): number {
    const first = this.samples[0];
    const last = this.samples.at(-1);
    if (!first || !last || last === first || time - last[1] > 60) return 0;
    return (last[0] - first[0]) / Math.max(1, last[1] - first[1]);
  }
}

/** True when the touched element sits in something that can still scroll sideways towards the finger's origin. */
export function scrollsSideways(target: EventTarget | null, root: HTMLElement): boolean {
  for (let el = target as HTMLElement | null; el && el !== root; el = el.parentElement) {
    if (el.dataset?.['noswipe'] !== undefined) return true;
    if (el.scrollWidth > el.clientWidth + 1 && el.scrollLeft > 0) {
      const o = getComputedStyle(el).overflowX;
      if (o === 'auto' || o === 'scroll') return true;
    }
  }
  return false;
}

const SLOP = 9;

export function attachDrag(el: HTMLElement, { axis, direction = 0, mouse = false }: DragOptions, h: DragHandlers): () => void {
  let id = -1;
  let x = 0;
  let y = 0;
  let origin = 0;
  let on = false;
  let v = new Velocity();
  const along = (e: PointerEvent) => (axis === 'x' ? e.clientX : e.clientY);

  const down = (e: PointerEvent) => {
    if (id !== -1 || !e.isPrimary || (e.pointerType === 'mouse' && (!mouse || e.button !== 0))) return;
    if (h.canStart && !h.canStart(e)) return;
    id = e.pointerId;
    x = e.clientX;
    y = e.clientY;
    on = false;
    v = new Velocity();
    v.add(along(e), e.timeStamp);
    h.onhold?.();
  };
  const move = (e: PointerEvent) => {
    if (e.pointerId !== id) return;
    const dx = e.clientX - x;
    const dy = e.clientY - y;
    const a = axis === 'x' ? dx : dy;
    const b = axis === 'x' ? dy : dx;
    if (!on) {
      if (Math.abs(b) > SLOP && Math.abs(b) > Math.abs(a)) return cancel(e);
      if (Math.abs(a) < SLOP) return;
      if (direction && Math.sign(a) !== direction) return cancel(e);
      on = true;
      // Start from here, not from the first touch, so nothing jumps by the slop distance.
      origin = along(e);
      try {
        el.setPointerCapture(id);
      } catch {
        // The pointer is already gone.
      }
      h.onstart();
    }
    v.add(along(e), e.timeStamp);
    h.onmove(along(e) - origin);
  };
  const finish = (e: PointerEvent) => {
    if (e.pointerId !== id) return;
    id = -1;
    // Taken away by the browser, for its own swipe back for example: then it must not count as one of ours.
    if (on && e.type === 'pointercancel') h.onend(0, 0);
    else if (on) h.onend(along(e) - origin, v.at(e.timeStamp));
    else h.onrelease?.();
    on = false;
  };
  const cancel = (e: PointerEvent) => {
    if (e.pointerId !== id) return;
    id = -1;
    h.onrelease?.();
  };
  // Otherwise the browser takes a fast swipe for a scroll that goes on gliding, and the next tap would only stop that.
  const keep = (e: TouchEvent) => {
    if (on && e.cancelable) e.preventDefault();
  };
  el.addEventListener('touchmove', keep, { passive: false });
  el.addEventListener('pointerdown', down);
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', finish);
  el.addEventListener('pointercancel', finish);
  return () => {
    el.removeEventListener('touchmove', keep);
    el.removeEventListener('pointerdown', down);
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', finish);
    el.removeEventListener('pointercancel', finish);
  };
}

/**
 * Pulling down inside a scroller that is already at its top. Needs touch events, because the browser
 * takes over vertical pointer gestures in scrollers.
 */
export function attachPull(scroller: HTMLElement, h: Pick<DragHandlers, 'onstart' | 'onmove' | 'onend'>): () => void {
  let start: Touch | null = null;
  let origin = 0;
  let on = false;
  let v = new Velocity();
  const at = (t: EventTarget | null): boolean => {
    for (let el = t as HTMLElement | null; el; el = el.parentElement) {
      if (el.scrollTop > 0) return false;
      if (el === scroller) return true;
    }
    return true;
  };
  const down = (e: TouchEvent) => {
    start = e.touches.length === 1 && !(e.target as HTMLElement).closest?.('[data-sheet-handle]') && at(e.target) ? e.touches[0]! : null;
    on = false;
    v = new Velocity();
  };
  const move = (e: TouchEvent) => {
    const t = e.touches[0];
    if (!start || !t) return;
    const dy = t.clientY - start.clientY;
    const dx = t.clientX - start.clientX;
    if (!on) {
      if (dy < -2 || Math.abs(dx) > Math.max(6, dy)) {
        start = null;
        return;
      }
      if (dy < 4) return;
      on = true;
      origin = t.clientY;
      h.onstart();
    }
    if (e.cancelable) e.preventDefault();
    v.add(t.clientY, e.timeStamp);
    h.onmove(Math.max(0, t.clientY - origin));
  };
  const up = (e: TouchEvent) => {
    const t = e.changedTouches[0];
    if (on && t) h.onend(Math.max(0, t.clientY - origin), e.type === 'touchcancel' ? 0 : v.at(e.timeStamp));
    on = false;
    start = null;
  };
  scroller.addEventListener('touchstart', down, { passive: true });
  scroller.addEventListener('touchmove', move, { passive: false });
  scroller.addEventListener('touchend', up);
  scroller.addEventListener('touchcancel', up);
  return () => {
    scroller.removeEventListener('touchstart', down);
    scroller.removeEventListener('touchmove', move);
    scroller.removeEventListener('touchend', up);
    scroller.removeEventListener('touchcancel', up);
  };
}
