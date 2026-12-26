import { useEffect, useRef, type RefObject } from 'react';
import { haptic } from '@/ui';

const DOUBLE = 230;
const HOLD = 420;
const SLOP = 10;

export interface CardGestures {
  open(id: string): void;
  /** Double tap, with the point that was touched. */
  love?(id: string, x: number, y: number): void;
  /** Long press. The finger may still be down: follow it with holdMove and holdEnd. */
  hold(id: string, x: number, y: number): void;
  holdMove(x: number, y: number): void;
  holdEnd(x: number, y: number): void;
  /** Two fingers closing: 1 is where they started, smaller is closer. */
  pinch?(ratio: number): void;
  pinchEnd?(ratio: number): void;
}

/** True for a tap on a button, link or player inside the note. */
const inner = (t: EventTarget | null) => !!(t as Element | null)?.closest?.('a, button, video, input, textarea');

/** Tap, double tap, long press and pinch on notes (elements with data-note) inside a scroller. */
export function useCardGestures(scroller: RefObject<HTMLElement | null>, handlers: CardGestures) {
  const h = useRef(handlers);
  useEffect(() => {
    h.current = handlers;
  });
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let tap: { id: string; timer: ReturnType<typeof setTimeout> } | undefined;
    let start: { x: number; y: number; id: string } | undefined;
    let holding = false;
    let swallow = false;
    let mouse = false;
    let spread = 0;
    let ratio = 1;
    const noteOf = (t: EventTarget | null) => (t as Element | null)?.closest?.<HTMLElement>('[data-note]')?.dataset['note'];
    const stop = () => {
      clearTimeout(timer);
      start = undefined;
    };
    const down = (e: PointerEvent) => {
      mouse = e.pointerType === 'mouse';
      if (!e.isPrimary) return stop();
      swallow = false;
      const id = noteOf(e.target);
      if (!id || mouse) return;
      start = { x: e.clientX, y: e.clientY, id };
      timer = setTimeout(() => {
        if (!start) return;
        holding = swallow = true;
        haptic('success');
        h.current.hold(start.id, start.x, start.y);
      }, HOLD);
    };
    const moved = (e: PointerEvent) => {
      if (holding) return h.current.holdMove(e.clientX, e.clientY);
      if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > SLOP) stop();
    };
    const up = (e: PointerEvent) => {
      stop();
      if (!holding || !e.isPrimary) return;
      holding = false;
      // The browser took the gesture away: leave the menu open.
      if (e.type === 'pointercancel') h.current.holdEnd(-1, -1);
      else h.current.holdEnd(e.clientX, e.clientY);
    };
    const gap = (e: TouchEvent) => Math.hypot(e.touches[0]!.clientX - e.touches[1]!.clientX, e.touches[0]!.clientY - e.touches[1]!.clientY);
    const touchStart = (e: TouchEvent) => {
      if (e.touches.length !== 2 || !h.current.pinch) return;
      stop();
      spread = gap(e);
      ratio = 1;
    };
    const touchMove = (e: TouchEvent) => {
      if (holding && e.cancelable) return e.preventDefault();
      if (!spread || e.touches.length !== 2) return;
      if (e.cancelable) e.preventDefault();
      ratio = gap(e) / spread;
      h.current.pinch?.(ratio);
    };
    const touchEnd = (e: TouchEvent) => {
      if (!spread || e.touches.length > 1) return;
      spread = 0;
      swallow = true;
      h.current.pinchEnd?.(ratio);
    };
    const click = (e: MouseEvent) => {
      if (swallow) {
        swallow = false;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      const id = noteOf(e.target);
      if (!id || inner(e.target)) return;
      // The note's own handler must not open it a second time.
      e.stopPropagation();
      if (getSelection()?.toString()) return;
      if (mouse || !h.current.love || e.detail === 0) return h.current.open(id);
      if (tap?.id === id) {
        clearTimeout(tap.timer);
        tap = undefined;
        return h.current.love(id, e.clientX, e.clientY);
      }
      clearTimeout(tap?.timer);
      tap = {
        id,
        timer: setTimeout(() => {
          tap = undefined;
          h.current.open(id);
        }, DOUBLE),
      };
    };
    const menu = (e: Event) => {
      if (!mouse) e.preventDefault();
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', moved);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('touchstart', touchStart, { passive: true });
    el.addEventListener('touchmove', touchMove, { passive: false });
    el.addEventListener('touchend', touchEnd);
    el.addEventListener('touchcancel', touchEnd);
    el.addEventListener('click', click, true);
    el.addEventListener('contextmenu', menu);
    return () => {
      clearTimeout(timer);
      clearTimeout(tap?.timer);
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', moved);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.removeEventListener('touchstart', touchStart);
      el.removeEventListener('touchmove', touchMove);
      el.removeEventListener('touchend', touchEnd);
      el.removeEventListener('touchcancel', touchEnd);
      el.removeEventListener('click', click, true);
      el.removeEventListener('contextmenu', menu);
    };
  }, [scroller]);
}
