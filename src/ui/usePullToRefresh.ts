import { useEffect, useRef, type RefObject } from 'react';
import { attachPull } from './gestures.ts';
import { toastError } from './Toast.tsx';

const TRIGGER = 72;
const REST = 56;

/**
 * Pull to refresh for any scroller. `indicator` is an absolutely positioned element at the top of the
 * scroller's parent; it and the content are moved directly, without renders.
 */
export function usePullToRefresh(scroller: RefObject<HTMLElement | null>, content: RefObject<HTMLElement | null>, indicator: RefObject<HTMLElement | null>, onRefresh: () => Promise<unknown>) {
  const run = useRef(onRefresh);
  useEffect(() => {
    run.current = onRefresh;
  });
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let busy = false;
    const place = (px: number, animate: boolean) => {
      const t = animate ? 'transform .3s cubic-bezier(.32,.72,0,1), opacity .3s' : '';
      if (content.current) {
        content.current.style.transition = t;
        content.current.style.transform = px ? `translate3d(0,${px}px,0)` : '';
      }
      if (indicator.current) {
        indicator.current.style.transition = t;
        indicator.current.style.opacity = String(Math.min(1, px / REST));
        indicator.current.style.transform = `translate3d(0,${px - REST}px,0) rotate(${px * 3}deg)`;
      }
    };
    place(0, false);
    // Resistance: the further it goes, the harder it gets.
    const soften = (d: number) => 170 * (1 - Math.exp(-d / 210));
    return attachPull(el, {
      onstart: () => undefined,
      onmove: (d) => {
        if (!busy) place(soften(d), false);
      },
      onend: (d) => {
        if (busy) return;
        if (soften(d) < TRIGGER) return place(0, true);
        busy = true;
        place(REST, true);
        const least = new Promise((r) => setTimeout(r, 500));
        void Promise.all([run.current().catch(toastError), least]).then(() => {
          busy = false;
          place(0, true);
        });
      },
    });
  }, [scroller, content, indicator]);
}
