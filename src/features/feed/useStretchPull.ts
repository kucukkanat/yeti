import { useEffect, useRef, type RefObject } from 'react';
import { attachPull, haptic, move, toastError } from '@/ui';

const TRIGGER = 74;
const REST = 84;
/** The further it goes, the harder it gets. */
const soften = (d: number) => 190 * (1 - Math.exp(-d / 230));

export interface PullLook {
  /** Called for every move of the finger, 0 at rest and 1 when letting go refreshes. */
  stretch(progress: number, px: number): void;
  /** The finger let go. `refreshing` tells whether anything follows. */
  release(refreshing: boolean, velocity: number): void;
  /** New notes are in (or not); shown for a moment before everything settles. */
  result(count: number): void;
  /** Everything is on its way back to the top. */
  leave?(): void;
  settled(): void;
}

/** Pull to refresh that hands the feel to the caller. Moves `content` directly, without renders. */
export function useStretchPull(scroller: RefObject<HTMLElement | null>, content: RefObject<HTMLElement | null>, refresh: () => Promise<number>, look: PullLook) {
  const latest = useRef({ refresh, look });
  useEffect(() => {
    latest.current = { refresh, look };
  });
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let busy = false;
    let armed = false;
    let alive = true;
    const body = () => move(content.current!);
    const back = () => {
      latest.current.look.leave?.();
      void body()
        .to({ y: 0 }, { spring: 'gentle' })
        .then((ok) => {
          if (!ok) return;
          el.removeAttribute('data-pulled');
          latest.current.look.settled();
        });
    };
    const off = attachPull(el, {
      onstart: () => undefined,
      onmove: (d) => {
        if (busy) return;
        const px = soften(d);
        if (px >= TRIGGER !== armed) {
          armed = !armed;
          haptic();
        }
        // Snapping would scroll against the pull; the style sheet turns it off for this.
        el.setAttribute('data-pulled', '');
        body().set({ y: px });
        latest.current.look.stretch(px / TRIGGER, px);
      },
      onend: (d, v) => {
        if (busy) return;
        const go = soften(d) >= TRIGGER;
        armed = false;
        latest.current.look.release(go, v);
        if (!go) return back();
        busy = true;
        void body().to({ y: REST }, { spring: 'bouncy' });
        const least = new Promise((r) => setTimeout(r, 550));
        void Promise.all([latest.current.refresh().catch((e: unknown) => (toastError(e), 0)), least]).then(([n]) => {
          if (!alive) return;
          latest.current.look.result(n);
          setTimeout(() => {
            busy = false;
            if (alive) back();
          }, 750);
        });
      },
    });
    return () => {
      alive = false;
      off();
    };
  }, [scroller, content]);
}
