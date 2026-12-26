import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';

/** How far from the screen a row is still there. More than a hard fling covers before the next look. */
const MARGIN = 1400;
/** Rows of a new list that are there from the start. More than one screen holds. */
const FIRST = 8;

type Look = (e: IntersectionObserverEntry, root: Element) => void;
interface Watcher {
  observer: IntersectionObserver;
  looks: Map<Element, Look>;
}
/** One observer per scroller, however long the list. */
const watchers = new WeakMap<Element, Watcher>();

function scrollerOf(el: Element): Element {
  for (let up = el.parentElement; up; up = up.parentElement) if (/auto|scroll/.test(getComputedStyle(up).overflowY)) return up;
  return document.documentElement;
}
function watch(el: Element, root: Element, look: Look): () => void {
  let w = watchers.get(root);
  if (!w) {
    const looks = new Map<Element, Look>();
    const observer = new IntersectionObserver((all) => all.forEach((e) => looks.get(e.target)?.(e, root)), { root: root === document.documentElement ? null : root, rootMargin: `${MARGIN}px 0px` });
    watchers.set(root, (w = { observer, looks }));
  }
  const { observer, looks } = w;
  looks.set(el, look);
  observer.observe(el);
  return () => {
    looks.delete(el);
    observer.unobserve(el);
    if (looks.size) return;
    observer.disconnect();
    watchers.delete(root);
  };
}
/** Browsers without scroll anchoring let the page jump when something above it changes its height. */
const anchors = (root: Element) => typeof CSS !== 'undefined' && CSS.supports('overflow-anchor', 'auto') && getComputedStyle(root).getPropertyValue('overflow-anchor') !== 'none';
/** What must not be torn out from under someone: a field in use, a video that plays, also in a small window of its own. */
const inUse = (el: Element) => el.contains(document.activeElement) || [...el.querySelectorAll<HTMLMediaElement>('video, audio')].some((m) => !m.paused);

/**
 * Lets a row of a long list be empty while it is far from the screen. Its box stays, with the height it had, so nothing
 * moves and the order is kept. Undefined while the row is there, otherwise the height to hold.
 */
function useNear(ref: RefObject<HTMLElement | null>, { there, estimate }: { there: boolean; estimate: number }): number | undefined {
  const [held, setHeld] = useState<number | undefined>(there ? undefined : estimate);
  const before = useRef(held);
  const root = useRef<Element>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    root.current = scrollerOf(el);
    return watch(el, root.current, (e) => {
      // Hidden along with its whole screen: nothing can be measured, and nothing is gained.
      if (e.isIntersecting) setHeld(undefined);
      else if (e.boundingClientRect.height > 0 && e.rootBounds?.height && !inUse(el)) setHeld(e.boundingClientRect.height);
    });
  }, [ref]);
  useLayoutEffect(() => {
    const was = before.current;
    before.current = held;
    const el = ref.current;
    const r = root.current;
    if (was === undefined || held !== undefined || !el || !r) return;
    // Back again above the screen, and not as tall as assumed, for example because the phone was unfolded.
    const box = el.getBoundingClientRect();
    const by = box.height - was;
    const view = r.getBoundingClientRect();
    if (Math.abs(by) < 0.5 || anchors(r)) return;
    if (box.top + was <= view.top) r.scrollTop += by;
  }, [held, ref]);
  return held;
}

/** The box for useNear, for lists whose rows have none of their own. */
export function Near({ index, estimate = 190, className, style, children }: { index: number; estimate?: number; className?: string; style?: CSSProperties; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const held = useNear(ref, { there: index < FIRST, estimate });
  return (
    <div ref={ref} {...{ [held === undefined ? 'data-near' : 'data-far']: '' }} className={className} style={{ ...style, display: 'flow-root', ...(held === undefined ? {} : { height: held }) }}>
      {held === undefined && children}
    </div>
  );
}

/** Calls `more` when the end of a list comes near, and again after each `size`, for pages shorter than the screen. */
export function useEndNear(more: () => void, size: unknown): (el: HTMLElement | null) => void {
  const run = useRef(more);
  const [el, setEl] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    run.current = more;
  });
  useLayoutEffect(() => {
    if (!el) return;
    const root = scrollerOf(el);
    const o = new IntersectionObserver(([x]) => x?.isIntersecting && run.current(), { root: root === document.documentElement ? null : root, rootMargin: '900px 0px' });
    o.observe(el);
    return () => o.disconnect();
  }, [el, size]);
  return useCallback((x) => setEl(x), []);
}
