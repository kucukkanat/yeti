import { startTransition, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react';
import type { TimelineItem, TimelineState } from '@/nostr';
import { calm, EmptyState, hop, move, Spinner } from '@/ui';
import { DeckCard } from './DeckCard';
import css from './deck.module.css';
import { keepPlace } from './layout';
import { flyPage, takeBook } from './pages';
import { takeLanding, type FeedView, type Place } from './place';
import { Reader, useReader } from './Reader';
import { isShaded } from './shade';
import { useCardGestures, type CardGestures } from './useCardGestures';
import { useStretchPull } from './useStretchPull';
import { WheelSteps } from './wheel';

interface Props {
  state: TimelineState;
  place: Place;
  ref: Ref<FeedView>;
  onCurrent(item: TimelineItem | undefined, index: number): void;
  onMore(): void;
  /** Asks the servers. What is new stays out of `state` until `reveal`. */
  refresh(): Promise<number>;
  reveal(): void;
  gestures: CardGestures;
}

/** Cards kept around the current one. */
const BEFORE = 2;
const AFTER = 3;

type Prop = 'transform' | 'translate' | 'opacity';
interface Parts extends Record<'card' | 'who' | 'text' | 'media' | 'tools' | 'glow', HTMLElement | null> {
  put(el: HTMLElement | null, prop: Prop, value: string): void;
}
const staged = new WeakMap<HTMLElement, Parts>();
/** The moving parts of a slot, looked up once, and a way to write to them that skips what they have already: at most two cards move at a time. */
function partsOf(slot: HTMLElement): Parts {
  const known = staged.get(slot);
  if (known?.text && [known.card, known.who, known.text, known.media, known.tools, known.glow].every((e) => !e || slot.contains(e))) return known;
  const card = slot.querySelector<HTMLElement>('[data-part="card"]');
  const find = (name: string) => card?.querySelector<HTMLElement>(`[data-part="${name}"]`) ?? null;
  const last = new Map<HTMLElement, string>();
  const parts: Parts = {
    card,
    who: find('who'),
    text: find('text'),
    media: find('media'),
    tools: find('tools'),
    glow: find('glow'),
    // Each part has one property that is moved. Browsers write values their own way, so what was set is remembered here.
    put(el, prop, value) {
      if (!el || last.get(el) === value) return;
      last.set(el, value);
      el.style[prop] = value;
    },
  };
  staged.set(slot, parts);
  return parts;
}

/** One note per screen. Native snapping does the scrolling; cards are staged from the scroll position. */
export function Deck({ state, place, ref, onCurrent, onMore, refresh, reveal, gestures }: Props) {
  const { items } = state;
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const band = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  const [current, setCurrent] = useState(() => Math.max(0, items.findIndex((i) => i.id === place.id)));
  /** The first picture needs only what can be seen; the cards around it follow. */
  const [near, setNear] = useState(true);
  useEffect(() => startTransition(() => setNear(false)), []);
  const ids = useRef<string[]>([]);
  const shown = useRef(current);
  const placed = useRef(false);
  const pinned = useRef(0);
  const held = useRef(false);
  /** A picture of the card that a page from the yeti's book is about to replace. */
  const leaving = useRef<HTMLElement>(undefined);
  /** Where a step is heading, so that quick steps add up. */
  const aim = useRef<{ index: number; until: number }>(undefined);

  // The slot is the scroller minus the peek of the next card and, on wide screens, of the one before.
  useLayoutEffect(() => {
    const el = scroller.current!;
    const read = () => {
      const style = getComputedStyle(el);
      setHeight(Math.round(el.clientHeight - (parseFloat(style.scrollPaddingBottom) || 0) - (parseFloat(style.scrollPaddingTop) || 0)));
    };
    read();
    const o = new ResizeObserver(read);
    o.observe(el);
    return () => o.disconnect();
  }, []);

  /** Puts every rendered card where it belongs for this scroll position. */
  const stage = useCallback(() => {
    const el = scroller.current;
    if (!el || !height || calm()) return;
    const at = el.scrollTop / height;
    for (const slot of el.querySelectorAll<HTMLElement>('[data-slot]')) {
      const p = at - Number(slot.dataset['slot']);
      const parts = partsOf(slot);
      const { card, put } = parts;
      if (!card) continue;
      const out = Math.max(0, Math.min(1, p));
      // Leaving: sinks back and tilts while the next one slides over it.
      const loose = out > 0.001 && out < 1;
      put(card, 'transform', loose ? `translate3d(0,${(out * height * 0.2).toFixed(1)}px,0) rotate(${(-2.6 * out).toFixed(2)}deg) scale(${(1 - 0.09 * out).toFixed(4)})` : '');
      if (card.hasAttribute('data-loose') !== loose) card.toggleAttribute('data-loose', loose);
      // Arriving: colour first, then the words catch up one after another.
      const wait = Math.max(0, Math.min(1, -p));
      const settle = wait >= 1 ? 1 : wait;
      const part = (e: HTMLElement | null, y: number) => put(e, 'translate', settle ? `0 ${(settle * settle * y).toFixed(1)}px` : '');
      // A waiting card shows its author at the very top; the space for the status bar opens up as it arrives.
      put(parts.who, 'translate', settle ? `0 calc(var(--drop) * ${(1 - settle).toFixed(3)})` : '');
      part(parts.text, 54);
      part(parts.media, 88);
      part(parts.tools, 124);
      put(parts.glow, 'opacity', wait > 0 && wait < 1 ? String((Math.sin(wait * Math.PI) * 0.7).toFixed(3)) : '0');
    }
  }, [height]);

  const go = useCallback(
    (index: number, smooth = true) => {
      const el = scroller.current;
      if (!el || !height) return;
      const now = Math.round(el.scrollTop / height);
      cancelAnimationFrame(pinned.current);
      // Browsers may stop a trip at a card on the way, so snapping waits until it is over, or until a finger takes hold.
      el.style.scrollSnapType = 'none';
      const until = performance.now() + 1500;
      const watch = () => {
        if (Math.abs(el.scrollTop - index * height) > 1 && performance.now() < until && !held.current) pinned.current = requestAnimationFrame(watch);
        else el.style.scrollSnapType = '';
      };
      pinned.current = requestAnimationFrame(watch);
      // Long trips start close to the end, so every trip takes about as long.
      if (smooth && !calm() && Math.abs(now - index) > 3) el.scrollTo({ top: (index + Math.sign(now - index) * 3) * height, behavior: 'instant' });
      el.scrollTo({ top: index * height, behavior: smooth && !calm() ? 'smooth' : 'instant' });
    },
    [height],
  );

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const touch = (e: TouchEvent) => (held.current = e.touches.length > 0);
    const names = ['touchstart', 'touchend', 'touchcancel'] as const;
    names.forEach((n) => el.addEventListener(n, touch, { passive: true }));
    return () => names.forEach((n) => el.removeEventListener(n, touch));
  }, []);

  const step = useCallback(
    (by: 1 | -1) => {
      const el = scroller.current;
      if (!el || !height) return;
      const now = performance.now();
      const from = aim.current && aim.current.until > now ? aim.current.index : Math.round(el.scrollTop / height);
      const index = Math.max(0, Math.min(ids.current.length, from + by));
      aim.current = { index, until: now + 700 };
      go(index);
    },
    [go, height],
  );
  // Browsers let a turn of the wheel spring back when it covers less than half a card.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const steps = new WheelSteps();
    const onWheel = (e: WheelEvent) => {
      // Zooming, or sideways.
      if (e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
      const by = steps.add(e.deltaY * unit, e.timeStamp);
      if (by) step(by);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [step]);

  /** Sets the position while rows change. Snapping is off for a moment: browsers follow the card that was snapped before. */
  const pin = useCallback((top: number) => {
    const el = scroller.current!;
    el.style.scrollSnapType = 'none';
    el.scrollTo({ top, behavior: 'instant' });
    cancelAnimationFrame(pinned.current);
    pinned.current = requestAnimationFrame(() => {
      if (Math.abs(el.scrollTop - top) > 1 && el.style.scrollSnapType) el.scrollTo({ top, behavior: 'instant' });
      el.style.scrollSnapType = '';
    });
  }, []);

  // Rows can appear above or vanish while someone reads; the note on screen stays on screen.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !height) return;
    const next = items.map((i) => i.id);
    const before = ids.current;
    ids.current = next;
    if (!placed.current) {
      placed.current = true;
      const i = Math.max(0, place.id ? next.indexOf(place.id) : 0);
      pin(i * height);
      stage();
      return;
    }
    if (before === next || !before.length) return stage();
    const book = takeBook();
    const old = leaving.current;
    leaving.current = undefined;
    const landed = next[0] !== before[0] && next[0] !== undefined && takeLanding(next[0]);
    const from = before.indexOf(place.id ?? '');
    // While the first page comes in, someone who has not moved yet stays with the newest note.
    const keep = landed || (state.status === 'loading' && from <= 0) ? undefined : keepPlace(before, next, place.id);
    // Nothing above has changed, as when older notes arrive. Setting the position would stop a swipe on iPhones.
    if (keep && keep === place.id && next.indexOf(keep) === from) return stage();
    // Without a place to keep (after a refresh) the newest note it is.
    const to = keep ? next.indexOf(keep) : 0;
    pin(to * height + (keep && from >= 0 ? Math.max(-height, Math.min(height, el.scrollTop - from * height)) : 0));
    if (book && !keep) {
      if (old) {
        old.setAttribute('aria-hidden', 'true');
        old.style.cssText = `position:absolute;inset:0 0 auto;height:${height}px;z-index:1;pointer-events:none`;
        content.current!.append(old);
        void move(old).to({ y: height + 200 }, { spring: 'gentle', delay: 160 }).then(() => old.remove());
      }
      next.slice(0, 2).forEach((id, i) => {
        const slot = before.includes(id) ? null : el.querySelector<HTMLElement>(`[data-id="${id}"]`);
        const page = slot?.querySelector<HTMLElement>('[data-nudge]');
        if (!slot || !page) return;
        slot.style.zIndex = String(3 - i);
        void flyPage(page, book, i).then(() => (slot.style.zIndex = ''));
      });
    } else if (keep !== place.id || landed) {
      const lift = el.querySelector<HTMLElement>(`[data-id="${next[Math.max(0, to)]}"] [data-nudge]`);
      if (lift && landed) void move(lift).set({ y: -height * 0.9, rotate: 5, scale: 0.7 }).to({ y: 0, rotate: 0, scale: 1 }, { spring: 'heavy' });
      else if (lift && keep) void move(lift).set({ y: height * 0.5 }).to({ y: 0 }, { spring: 'snappy' });
    }
    place.id = next[Math.max(0, to)] ?? next[0];
    stage();
  }, [items, height, place, stage, pin, state.status]);

  useLayoutEffect(stage);

  useEffect(() => {
    const el = scroller.current;
    if (!el || !height) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      stage();
      const i = Math.max(0, Math.min(ids.current.length - 1, Math.round(el.scrollTop / height)));
      place.id = ids.current[i];
      if (i !== shown.current) {
        shown.current = i;
        setCurrent(i);
        const avatar = el.querySelector<HTMLElement>(`[data-slot="${i}"] [data-part="avatar"]`);
        if (avatar) void hop(avatar, 0.7);
      }
    };
    const onScroll = () => (frame ||= requestAnimationFrame(update));
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener('scroll', onScroll);
    };
  }, [height, place, stage]);

  const item = items[Math.min(current, items.length - 1)];
  const report = useRef(onCurrent);
  useEffect(() => {
    report.current = onCurrent;
  });
  useEffect(() => report.current(item, current), [item, current]);
  const nearEnd = current > items.length - 9;
  useEffect(() => {
    if (nearEnd && height && !state.loadingMore) onMore();
    // Runs again as pages arrive.
  }, [nearEnd, height, items.length, state.loadingMore, onMore]);

  useImperativeHandle(ref, () => ({ toTop: () => go(0), step, page: step, selected: () => place.id }), [go, step, place]);
  useCardGestures(scroller, gestures);
  // The card that was on screen makes way for the page that lands there.
  const { story, pulled, tell, clear } = useReader(() => {
    const card = scroller.current?.querySelector<HTMLElement>(`[data-slot="${shown.current}"] [data-nudge]`);
    if (card && !calm()) leaving.current = card.cloneNode(true) as HTMLElement;
    reveal();
  });
  useStretchPull(scroller, content, refresh, {
    stretch: (p) => {
      pulled.current = p;
      clear();
      if (band.current) move(band.current).set({ y: Math.max(0, 46 - p * 46) });
    },
    release: (yes) => {
      if (yes) pulled.current = undefined;
    },
    result: tell,
    // All of him, below the clock.
    rest: () => 104 + (parseFloat(getComputedStyle(band.current!).paddingTop) || 0),
    settled: () => {
      pulled.current = undefined;
      clear();
    },
  });

  const from = Math.max(0, current - (near ? 0 : BEFORE));
  const to = current + (near ? 1 : AFTER);
  const end = items.length;
  return (
    <div ref={scroller} className={css['deck']} data-scroller="">
      <div ref={content} className={css['track']} style={{ height: (end + 1) * height }}>
        <div className={css['band']}>
          <div ref={band} className={css['reader']}>
            <Reader story={story} size={92} />
          </div>
        </div>
        {height > 0 && items.slice(from, to + 1).map((i, n) => <DeckCard key={i.id} item={i} height={height} index={from + n} current={from + n === current} shaded={isShaded(items, from + n)} />)}
        {height > 0 && current + AFTER >= end && (
          <div className={css['slot']} data-slot={end} data-id="" style={{ height: '100%', maxHeight: height + 150, top: end * height }}>
            <div className={css['end']}>
              {state.end || state.offline ? (
                <EmptyState pose={state.offline ? 'cable' : 'sleep'} title={state.offline ? 'You are offline' : 'That is everything'}>
                  {state.offline ? 'Older notes load when you have a connection.' : 'You have read all the way back.'}
                </EmptyState>
              ) : (
                <Spinner />
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
