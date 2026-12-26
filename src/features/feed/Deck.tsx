import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react';
import type { TimelineItem, TimelineState } from '@/nostr';
import { calm, EmptyState, hop, Mascot, move, Spinner } from '@/ui';
import { DeckCard } from './DeckCard';
import css from './deck.module.css';
import { keepPlace } from './layout';
import { takeLanding, type FeedView, type Place } from './place';
import { useCardGestures, type CardGestures } from './useCardGestures';
import { useStretchPull } from './useStretchPull';

interface Props {
  state: TimelineState;
  place: Place;
  ref: Ref<FeedView>;
  onCurrent(item: TimelineItem | undefined, index: number): void;
  onMore(): void;
  refresh(): Promise<number>;
  gestures: CardGestures;
}

/** Cards kept around the current one. */
const BEFORE = 2;
const AFTER = 3;

/** One note per screen. Native snapping does the scrolling; cards are staged from the scroll position. */
export function Deck({ state, place, ref, onCurrent, onMore, refresh, gestures }: Props) {
  const { items } = state;
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const band = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  const [current, setCurrent] = useState(() => Math.max(0, items.findIndex((i) => i.id === place.id)));
  const [found, setFound] = useState<string | null>(null);
  const ids = useRef<string[]>([]);
  const shown = useRef(current);
  const placed = useRef(false);
  const pinned = useRef(0);

  // The slot is the scroller minus the peek of the next card.
  useLayoutEffect(() => {
    const el = scroller.current!;
    const read = () => setHeight(Math.round(el.clientHeight - parseFloat(getComputedStyle(el).scrollPaddingBottom || '0')));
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
      const card = slot.querySelector<HTMLElement>('[data-part="card"]');
      if (!card) continue;
      const out = Math.max(0, Math.min(1, p));
      // Leaving: sinks back and tilts while the next one slides over it.
      card.style.transform = out > 0.001 && out < 1 ? `translate3d(0,${(out * height * 0.2).toFixed(1)}px,0) rotate(${(-2.6 * out).toFixed(2)}deg) scale(${(1 - 0.09 * out).toFixed(4)})` : '';
      card.toggleAttribute('data-loose', out > 0.001 && out < 1);
      // Arriving: colour first, then the words catch up one after another.
      const wait = Math.max(0, Math.min(1, -p));
      const settle = wait >= 1 ? 1 : wait;
      const part = (name: string, y: number) => {
        const e = card.querySelector<HTMLElement>(`[data-part="${name}"]`);
        if (e) e.style.translate = settle ? `0 ${(settle * settle * y).toFixed(1)}px` : '';
      };
      part('text', 54);
      part('media', 88);
      part('tools', 124);
      const glow = card.querySelector<HTMLElement>('[data-part="glow"]');
      if (glow) glow.style.opacity = wait > 0 && wait < 1 ? String((Math.sin(wait * Math.PI) * 0.7).toFixed(3)) : '0';
    }
  }, [height]);

  const go = useCallback(
    (index: number, smooth = true) => {
      const el = scroller.current;
      if (!el || !height) return;
      const now = Math.round(el.scrollTop / height);
      cancelAnimationFrame(pinned.current);
      el.style.scrollSnapType = '';
      // Long trips start close to the end, so every trip takes about as long.
      if (smooth && !calm() && Math.abs(now - index) > 3) el.scrollTo({ top: (index + Math.sign(now - index) * 3) * height, behavior: 'instant' });
      el.scrollTo({ top: index * height, behavior: smooth && !calm() ? 'smooth' : 'instant' });
    },
    [height],
  );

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
    const landed = next[0] !== before[0] && next[0] !== undefined && takeLanding(next[0]);
    const from = before.indexOf(place.id ?? '');
    // While the first page comes in, someone who has not moved yet stays with the newest note.
    const keep = landed || (state.status === 'loading' && from <= 0) ? undefined : keepPlace(before, next, place.id);
    // Without a place to keep (after a refresh) the newest note it is.
    const to = keep ? next.indexOf(keep) : 0;
    pin(to * height + (keep && from >= 0 ? Math.max(-height, Math.min(height, el.scrollTop - from * height)) : 0));
    if (keep !== place.id || landed) {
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

  useImperativeHandle(ref, () => ({ toTop: () => go(0), flyTo: (id) => ids.current.includes(id) && go(ids.current.indexOf(id)) }), [go]);
  useCardGestures(scroller, gestures);
  const pulled = useRef<number | undefined>(undefined);
  useStretchPull(scroller, content, refresh, {
    stretch: (p) => {
      pulled.current = p;
      if (found) setFound(null);
      if (band.current) move(band.current).set({ y: Math.max(0, 46 - p * 46), scaleY: 0.85 + Math.min(1.3, p) * 0.15 });
    },
    release: (yes) => {
      pulled.current = undefined;
      if (yes && band.current) void hop(band.current);
    },
    result: (n) => {
      setFound(n ? `${n} new` : 'Nothing new yet');
      if (n && band.current) void hop(band.current, 1.3);
    },
    settled: () => {
      pulled.current = undefined;
      setFound(null);
    },
  });

  const from = Math.max(0, current - BEFORE);
  const end = items.length;
  return (
    <div ref={scroller} className={css['deck']} data-scroller="">
      <div ref={content} className={css['track']} style={{ height: (end + 1) * height }}>
        <div className={css['band']} aria-hidden={!found}>
          <span role="status" className={css['found']}>
            {found}
          </span>
          <div ref={band}>
            <Mascot pose={found ? (found.endsWith('new') ? 'happy' : 'shrug') : 'idle'} size={92} pull={pulled} pokeable={false} />
          </div>
        </div>
        {height > 0 && items.slice(from, current + AFTER + 1).map((i, n) => <DeckCard key={i.id} item={i} height={height} index={from + n} current={from + n === current} />)}
        {height > 0 && current + AFTER >= end && (
          <div className={css['slot']} data-slot={end} data-id="" style={{ height: '100%', maxHeight: height + 150, top: end * height }}>
            <div className={css['end']}>
              {state.end || state.offline ? (
                <EmptyState pose="sleep" title={state.offline ? 'You are offline' : 'That is everything'}>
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
