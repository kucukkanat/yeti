import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { attachDrag, attachPull, scrollsSideways } from './gestures.ts';
import { Slide } from './slide.ts';
import css from './Stack.module.css';

export interface StackEntry {
  key: string;
  presentation: 'push' | 'sheet';
  /** Sheets only: fill the height or fit the content. */
  size?: 'full' | 'auto';
  node: ReactNode;
  label?: string;
}
interface Props {
  /** The bottom of the stack: the tabs. */
  base: ReactNode;
  entries: StackEntry[];
  /** The person asked to leave the top entry. Remove it from `entries` in response. */
  onPop(): void;
  /** Skip the animation for the change being rendered (the browser already animated it). */
  instant?: boolean;
  /** Wide screens: pushed screens have a place of their own next to the base, which stays in use. */
  beside?: boolean;
  /** Something in the base was clicked. */
  onBaseClick?(): void;
}
type Rendered = StackEntry & { exiting?: boolean };

/**
 * Screens sliding over each other. Interruptible at every point: a finger can catch a screen while it
 * moves, and pushing or popping mid-flight continues from the current position.
 */
export function Stack({ base, entries, onPop, instant = false, beside = false, onBaseClick }: Props) {
  const [shown, setShown] = useState<Rendered[]>(entries);
  const [seen, setSeen] = useState(entries);
  if (seen !== entries) {
    // Entries that vanished stay on screen until they have slid out. If several go at once only the
    // top one is seen leaving, together with the screen under it when it is a sheet: that screen has to put back what it covers.
    setSeen(entries);
    const keep = new Set(entries.map((e) => e.key));
    const lost = seen.filter((e) => !keep.has(e.key));
    const gone = lost.filter((e) => e === lost.at(-1) || e === lost.findLast((x) => x.presentation === 'push'));
    const still = shown.filter((e) => e.exiting && !keep.has(e.key));
    const leaving = [...still, ...gone.filter((g) => !still.some((e) => e.key === g.key)).map((g) => ({ ...g, exiting: true }))];
    setShown([...entries, ...leaving]);
  }

  const baseRef = useRef<HTMLDivElement>(null);
  const slides = useRef(new Map<string, Slide>());
  const mounted = useRef(false);
  /** Keys whose exit was started by a gesture, with the speed of the finger. */
  const thrown = useRef(new Map<string, number>());
  const animated = useRef(new Set<string>());

  const remove = useCallback((key: string) => {
    slides.current.get(key)?.dispose();
    slides.current.delete(key);
    animated.current.delete(key);
    thrown.current.delete(key);
    setShown((s) => s.filter((e) => e.key !== key));
  }, []);

  useLayoutEffect(() => {
    for (const e of shown) {
      const slide = slides.current.get(e.key);
      if (!slide) continue;
      if (e.exiting) {
        const id = `out:${e.key}`;
        if (animated.current.has(id)) continue;
        animated.current.add(id);
        const done = () => {
          animated.current.delete(id);
          remove(e.key);
        };
        if (instant) {
          slide.drop();
          done();
        } else slide.close(thrown.current.get(e.key) ?? 0, done);
      } else if (!animated.current.has(e.key)) {
        animated.current.add(e.key);
        if (mounted.current && !instant) slide.enter();
        else slide.settle();
      }
    }
    mounted.current = true;
  }, [shown, instant, remove]);

  // Going wide or narrow with something open: put back what a slide had moved aside.
  useLayoutEffect(() => {
    if (!beside) return;
    for (const el of [baseRef.current, ...[...slides.current.values()].map((s) => s.el)]) if (el) el.style.visibility = el.style.transform = '';
  }, [beside]);

  const top = entries.at(-1);

  return (
    <div className={css['stack']}>
      <div ref={baseRef} className={css['base']} inert={beside ? entries.some((e) => e.presentation === 'sheet') : entries.length > 0} onClickCapture={onBaseClick}>
        {base}
      </div>
      {shown.map((e) => (
        <Layer
          key={e.key}
          entry={e}
          top={e.key === top?.key}
          onPop={(velocity) => {
            thrown.current.set(e.key, velocity);
            onPop();
          }}
          register={(slide) => {
            slides.current.set(e.key, slide);
          }}
          below={() => {
            if (beside) return null;
            // The nearest full screen underneath, ignoring sheets and screens that are leaving.
            const list = shown.filter((x) => !x.exiting || x.key === e.key);
            for (let i = list.findIndex((x) => x.key === e.key) - 1; i >= 0; i--) {
              const x = list[i]!;
              if (x.presentation === 'push') return slides.current.get(x.key)?.el ?? null;
            }
            return baseRef.current;
          }}
        />
      ))}
    </div>
  );
}

function Layer(p: { entry: Rendered; top: boolean; onPop(velocity: number): void; register(s: Slide): void; below(): HTMLElement | null }) {
  const { entry } = p;
  const el = useRef<HTMLElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const latest = useRef(p);
  useLayoutEffect(() => {
    latest.current = p;
  });
  const sheet = entry.presentation === 'sheet';

  useLayoutEffect(() => {
    const node = el.current!;
    const slide = new Slide(node, sheet ? 'y' : 'x', () => (sheet ? null : latest.current.below()), () => scrim.current);
    latest.current.register(slide);
    let from = 0;
    /** A touch stopped it on its way. Whatever the touch turns out to be, it has to go on from there. */
    let caught = false;
    const size = () => (sheet ? node.offsetHeight : node.offsetWidth);
    const leaving = () => !!latest.current.entry.exiting;
    const free = () => latest.current.top && !leaving();
    const handlers = {
      onhold: () => {
        caught = slide.running;
        from = caught ? slide.hold() : 0;
      },
      onstart: () => {
        from = Math.max(0, slide.hold());
      },
      // Closed by something else while the finger is down: it is on its way out, and only that may finish it.
      onmove: (d: number) => {
        if (!leaving()) slide.set(Math.max(0, from + d));
      },
      onend: (d: number, v: number) => {
        caught = false;
        if (leaving()) return;
        const at = Math.max(0, from + d);
        // Let go fast: follow the finger. Let go slowly: whichever side is nearer.
        const leave = v > 0.45 || (v > -0.25 && at > size() * 0.4);
        if (leave && free()) latest.current.onPop(Math.max(0, v));
        else slide.open(Math.max(0, -v));
      },
      onrelease: () => {
        // Also at 0: it may have arrived and still have to clean up.
        if (caught && !leaving()) slide.resume();
        caught = false;
        from = 0;
      },
    };
    const off: (() => void)[] = [];
    if (sheet) {
      const handle = node.querySelector<HTMLElement>('[data-sheet-handle]');
      if (handle) off.push(attachDrag(handle, { axis: 'y', mouse: true }, { ...handlers, canStart: free }));
      off.push(attachPull(node, { ...handlers, onstart: () => (from = Math.max(0, slide.hold())) }));
    } else {
      // While it moves it can be caught anywhere, also beside it.
      const mine = (e: PointerEvent) => (slide.running ? !latest.current.entry.exiting : node.contains(e.target as Node));
      off.push(attachDrag(node.parentElement!, { axis: 'x', direction: 1 }, { ...handlers, canStart: (e) => free() && mine(e) && !scrollsSideways(e.target, node) }));
    }
    return () => {
      off.forEach((f) => f());
      slide.dispose();
    };
  }, [sheet]);

  // Keyboard and screen reader focus follows the screen in, and returns to where it came from as it leaves.
  const exiting = !!entry.exiting;
  const before = useRef<HTMLElement | null>(null);
  // At once, not when the browser gets to it: the next key is not meant for a field that is leaving.
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (exiting && active instanceof HTMLElement && el.current?.contains(active)) active.blur();
  }, [exiting]);
  useEffect(() => {
    if (exiting) {
      if (before.current?.isConnected) before.current.focus({ preventScroll: true });
      return;
    }
    const node = el.current;
    if (!node || node.contains(document.activeElement)) return;
    before.current = document.activeElement as HTMLElement | null;
    (node.querySelector<HTMLElement>('[data-autofocus]') ?? node).focus({ preventScroll: true });
  }, [exiting]);

  const inert = !p.top || exiting;
  if (!sheet)
    return (
      <section ref={el} data-layer="" className={`${css['push']} ${entry.exiting ? css['exiting'] : ''}`} inert={inert} tabIndex={-1} aria-label={entry.label} style={{ outline: 'none' }}>
        {entry.node}
      </section>
    );
  return (
    <div className={`${css['sheet']} ${entry.exiting ? css['exiting'] : ''}`} inert={inert}>
      <div ref={scrim} className={css['scrim']} onClick={() => p.onPop(0)} />
      <section
        ref={el}
        className={`${css['panel']} ${entry.size === 'auto' ? '' : css['full']}`}
        role="dialog"
        aria-modal="true"
        aria-label={entry.label}
        tabIndex={-1}
        style={{ outline: 'none' }}
      >
        {entry.node}
      </section>
    </div>
  );
}
