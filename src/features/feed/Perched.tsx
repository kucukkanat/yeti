import { memo, startTransition, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useReducer, useRef, useState, type ReactNode, type Ref } from 'react';
import { useEvent, useProfile, type TimelineItem, type TimelineState } from '@/nostr';
import { Avatar, calm, EmptyState, hop, Mascot, move, NoteRow, Pressable, Spinner, wobble } from '@/ui';
import { keepPlace, type RowLayout } from './layout';
import css from './perched.module.css';
import { takeLanding, type FeedView, type Place } from './place';
import { useCardGestures, type CardGestures } from './useCardGestures';
import { useStretchPull } from './useStretchPull';

interface Props {
  state: TimelineState;
  place: Place;
  layout: RowLayout;
  ref: Ref<FeedView>;
  onCurrent(item: TimelineItem | undefined, index: number): void;
  onMore(): void;
  refresh(): Promise<number>;
  gestures: CardGestures;
  /** Buttons in the header: new notes and the mode switch. Drawn twice, in the large header and in the small bar. */
  tools: ReactNode;
}
const OVERSCAN = 500;
/** Time between two jumps of the yeti while the servers are asked. */
const JUMP = 460;
/** From taking off to landing on the title. */
const AIR = 150;
/** How far his feet reach below the top of the title's box, down to its letters. */
const STAND = 9;

/** The list with people sitting on the edge of its header. Rows are virtual; only what is near the screen exists. */
export function Perched({ state, place, layout, ref, onCurrent, onMore, refresh, gestures, tools }: Props) {
  const { items } = state;
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const header = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const flock = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const yeti = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLSpanElement>(null);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  /** The first picture needs only what can be seen; the rows around it follow. */
  const [near, setNear] = useState(true);
  useEffect(() => startTransition(() => setNear(false)), []);
  const [bar, setBar] = useState(false);
  const [found, setFound] = useState<string | null>(null);
  const [top, setTop] = useState(0);
  /** The note chosen with the keyboard. */
  const [cursor, setCursor] = useState<string>();
  const cursorRef = useRef<string>(undefined);
  const ids = useMemo(() => items.map((i) => i.id), [items]);
  const view = useRef({ ids: [] as string[], y: 0, height: 800, anchor: undefined as string | undefined, gap: 0, moving: false, touching: false, drift: 0, placed: false, tops: new Map<string, number>() });
  const v = view.current;

  if (v.ids !== ids) layout.setRows(ids);
  const headerHeight = () => header.current?.offsetHeight ?? 0;

  const y = v.y - headerHeight() + v.drift;
  // Before the first layout the place in the list decides what is drawn.
  const guess = v.placed ? y : ((place.id && layout.top(place.id)) || 0) - 200;
  const over = near ? 60 : OVERSCAN;
  const [from, to] = layout.range(guess - over, guess + v.height + over);

  /** Remembers which row is at the top of the screen and how far it has scrolled past. */
  const mark = useCallback(() => {
    const y = v.y - headerHeight() + v.drift;
    // The first row that is not under the small bar.
    const i = layout.at(Math.max(0, y + (y > -60 ? 64 : 0)));
    v.anchor = v.ids[i];
    v.gap = layout.topAt(i) - y;
    place.id = v.anchor;
    return i;
  }, [layout, place, v]);

  // Sizes above the screen may turn out different from the guess, and rows may come and go. Keep the
  // row being read where it is. Changing scrollTop would stop a fling on iOS, so while moving the
  // difference is taken up by an offset and settled later.
  const correct = useCallback(
    (by: number) => {
      const el = scroller.current;
      if (!el || Math.abs(by) < 0.5) return 0;
      if (v.moving || v.touching) {
        v.drift += by;
        list.current!.style.top = `${-v.drift}px`;
      } else {
        el.scrollTop += by;
        v.y = el.scrollTop;
      }
      return by;
    },
    [v],
  );

  useLayoutEffect(() => {
    const el = scroller.current!;
    const before = v.ids;
    const anchor = v.anchor;
    v.ids = ids;
    v.height = el.clientHeight;
    if (!v.placed) {
      if (!ids.length) return;
      v.placed = true;
      const y = place.id ? layout.top(place.id) : 0;
      // The first note rests under the whole header, others right below the small bar.
      if (y) el.scrollTop = headerHeight() + y - 60;
      v.y = el.scrollTop;
      const keep = place.id;
      mark();
      if (keep && layout.indexOf(keep) >= 0) {
        v.anchor = place.id = keep;
        v.gap = layout.top(keep)! - (v.y - headerHeight());
      }
      redraw();
      return;
    }
    if (before === ids) return;
    const rows = [...list.current!.querySelectorAll<HTMLElement>('[data-row]')];
    const atTop = v.y < 8;
    const keep = keepPlace(before, ids, anchor);
    let moved = 0;
    if (!atTop && keep) {
      const y = v.y - headerHeight() + v.drift;
      moved = correct(layout.top(keep)! - (keep === anchor ? v.gap : 0) - y);
    }
    // Rows that changed place slide there; new ones drop in from above.
    if (!calm() && before.length)
      for (const row of rows) {
        const id = row.dataset['row']!;
        const inner = row.firstElementChild as HTMLElement;
        const old = v.tops.get(id);
        if (!before.includes(id)) {
          if (atTop && ids.indexOf(id) < 6) {
            const mine = takeLanding(id);
            void move(inner)
              .set(mine ? { y: -260, scale: 0.7, rotate: -5 } : { y: -36, opacity: 0 })
              .to({ y: 0, scale: 1, rotate: 0, opacity: 1 }, { spring: mine ? 'heavy' : 'snappy' });
          }
        } else if (old !== undefined) {
          const shift = old - layout.top(id)! + moved;
          if (Math.abs(shift) > 1 && Math.abs(shift) < 1500) void move(inner).set({ y: move(inner).get('y') + shift }).to({ y: 0 }, { spring: 'snappy' });
        }
      }
    mark();
  }, [ids, layout, place, v, mark, correct]);
  // After every render, for comparison with the next one.
  useLayoutEffect(() => {
    v.tops = new Map(ids.slice(from, to).map((id) => [id, layout.top(id)!]));
  });

  // One observer for all rows.
  const observer = useRef<ResizeObserver>(undefined);
  const watch = useCallback(
    (el: HTMLElement | null) => {
      if (!el) return;
      observer.current ??= new ResizeObserver((entries) => {
        let changed = false;
        for (const e of entries) {
          const row = e.target as HTMLElement;
          if (row.isConnected && layout.measure(row.dataset['row']!, row.offsetHeight)) changed = true;
        }
        if (!changed) return;
        const before = v.anchor ? layout.top(v.anchor) : undefined;
        layout.compute();
        const after = v.anchor ? layout.top(v.anchor) : undefined;
        if (before !== undefined && after !== undefined && v.y > 8) correct(after - before);
        redraw();
      });
      observer.current.observe(el);
      return () => observer.current?.unobserve(el);
    },
    [layout, v, correct],
  );
  useEffect(() => () => observer.current?.disconnect(), []);

  useEffect(() => {
    const el = scroller.current!;
    let frame = 0;
    let idle: ReturnType<typeof setTimeout> | undefined;
    let lastY = el.scrollTop;
    let lastT = 0;
    let range = '';
    const rest = () => {
      if (v.touching) return;
      v.moving = false;
      if (v.drift) {
        const d = v.drift;
        v.drift = 0;
        list.current!.style.top = '';
        el.scrollTop += d;
        v.y = el.scrollTop;
      }
      lean(flock.current, 0);
    };
    const update = (t: number) => {
      frame = 0;
      v.y = el.scrollTop;
      const speed = lastT && t > lastT ? (v.y - lastY) / Math.max(8, t - lastT) : 0;
      lastY = v.y;
      lastT = t;
      // Near the start the offset has to be settled now, or the list would not meet the header.
      if (v.drift && v.y < headerHeight() + 40) {
        v.drift = 0;
        list.current!.style.top = '';
      }
      const i = mark();
      setTop(i);
      const collapsed = v.y > headerHeight() - 112;
      setBar(collapsed);
      if (v.y < headerHeight()) lean(flock.current, speed, Math.min(1, v.y / Math.max(1, headerHeight() - 60)));
      const y = v.y - headerHeight() + v.drift;
      const next = layout.range(y - OVERSCAN / 2, y + v.height + OVERSCAN / 2).join();
      if (next !== range) {
        range = next;
        redraw();
      }
      clearTimeout(idle);
      idle = setTimeout(rest, 140);
    };
    const onScroll = () => {
      v.moving = true;
      frame ||= requestAnimationFrame(update);
    };
    const touch = (e: TouchEvent) => {
      v.touching = e.touches.length > 0;
      if (!v.touching) {
        clearTimeout(idle);
        idle = setTimeout(rest, 140);
      }
    };
    const size = new ResizeObserver(() => {
      v.height = el.clientHeight;
      redraw();
    });
    size.observe(el);
    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('touchstart', touch, { passive: true });
    el.addEventListener('touchend', touch, { passive: true });
    el.addEventListener('touchcancel', touch, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(idle);
      size.disconnect();
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('touchstart', touch);
      el.removeEventListener('touchend', touch);
      el.removeEventListener('touchcancel', touch);
    };
  }, [layout, mark, v]);

  const item = items[Math.min(top, items.length - 1)];
  const report = useRef(onCurrent);
  useEffect(() => {
    report.current = onCurrent;
  });
  useEffect(() => report.current(item, top), [item, top]);

  const nearEnd = to > items.length - 8;
  useEffect(() => {
    if (nearEnd && !state.loadingMore) onMore();
  }, [nearEnd, items.length, state.loadingMore, onMore]);

  const stopFlight = useRef<() => void>(undefined);
  const flyTo = useCallback(
    (id: string, greeting = true) => {
      const el = scroller.current;
      const to = layout.top(id);
      if (!el || to === undefined) return;
      const first = !layout.indexOf(id);
      const target = Math.max(0, headerHeight() + to - (first ? headerHeight() : 60));
      const far = target - el.scrollTop;
      const rowOf = () => list.current?.querySelector<HTMLElement>(`[data-row="${id}"]`);
      const greet = () => {
        const row = rowOf();
        const avatar = row?.querySelector<HTMLElement>('[data-part="avatar"]');
        if (avatar) void hop(avatar, 1.2);
      };
      if (calm()) el.scrollTop = target;
      else {
        // Start long trips closer, so the flight is always short.
        if (Math.abs(far) > 2600) el.scrollTop = target - Math.sign(far) * 2600;
        el.scrollTo({ top: target, behavior: 'smooth' });
      }
      let still = 0;
      let last = -1;
      let tries = 0;
      stopFlight.current?.();
      const wait = setInterval(() => {
        still = el.scrollTop === last ? still + 1 : 0;
        last = el.scrollTop;
        // Longer than it takes to settle the offset from rows measured on the way.
        if (still < 3) return;
        // Those rows were not as tall as assumed: aim again from where the note really is.
        const at = rowOf()?.getBoundingClientRect().top;
        const off = first ? -el.scrollTop : at === undefined ? target - el.scrollTop : at - el.getBoundingClientRect().top - 60;
        const room = off > 0 ? el.scrollHeight - el.clientHeight - el.scrollTop : el.scrollTop;
        if (Math.abs(off) > 2 && room > 2 && tries++ < 4) {
          still = 0;
          el.scrollTo({ top: el.scrollTop + off, behavior: calm() ? 'instant' : 'smooth' });
          return;
        }
        stop();
        if (greeting) greet();
      }, 60);
      // A finger or a wheel takes over.
      const stop = () => {
        clearInterval(wait);
        clearTimeout(limit);
        el.removeEventListener('pointerdown', stop);
        el.removeEventListener('wheel', stop);
      };
      const limit = setTimeout(stop, 4000);
      el.addEventListener('pointerdown', stop, { passive: true });
      el.addEventListener('wheel', stop, { passive: true });
      stopFlight.current = stop;
    },
    [layout],
  );
  useImperativeHandle(
    ref,
    () => ({
      toTop: () => {
        const el = scroller.current;
        if (!el) return;
        if (!calm() && el.scrollTop > 3000) el.scrollTop = 3000;
        el.scrollTo({ top: 0, behavior: calm() ? 'instant' : 'smooth' });
      },
      flyTo,
      step: (by) => {
        const now = cursorRef.current ?? place.id;
        const i = layout.indexOf(now ?? '');
        // The first press picks the note at the top of the screen.
        const id = v.ids[Math.max(0, Math.min(v.ids.length - 1, cursorRef.current ? i + by : Math.max(0, i)))];
        if (!id) return;
        cursorRef.current = id;
        setCursor(id);
        flyTo(id, false);
      },
      page: (by) => {
        const el = scroller.current;
        el?.scrollBy({ top: by * (el.clientHeight - 120), behavior: calm() ? 'instant' : 'smooth' });
      },
      selected: () => cursorRef.current ?? place.id,
    }),
    [flyTo, layout, place, v],
  );
  // Reading on with the mouse or a finger puts the keyboard's choice away.
  useEffect(() => {
    const el = scroller.current!;
    const drop = () => {
      cursorRef.current = undefined;
      setCursor(undefined);
    };
    el.addEventListener('wheel', drop, { passive: true });
    el.addEventListener('pointerdown', drop, { passive: true });
    return () => {
      el.removeEventListener('wheel', drop);
      el.removeEventListener('pointerdown', drop);
      stopFlight.current?.();
    };
  }, []);
  useCardGestures(scroller, gestures);
  // Pulling brings the yeti in from above, arms up, until he stands on the title. He jumps on it while the
  // servers are asked, says how it went, and leaves through the top again.
  const pulled = useRef<number | undefined>(undefined);
  const floor = useRef(0);
  const jumping = useRef<ReturnType<typeof setInterval>>(undefined);
  const landing = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [reaction, setReaction] = useState<{ pose: 'happy' | 'shrug'; n: number }>({ pose: 'happy', n: 0 });
  const rest = () => {
    clearInterval(jumping.current);
    clearTimeout(landing.current);
  };
  useEffect(() => rest, []);
  useLayoutEffect(() => {
    if (found && words.current) void move(words.current).set({ x: -18, scale: 0.7, opacity: 0 }).to({ x: 0, scale: 1, opacity: 1 }, { spring: 'bouncy' });
  }, [found]);
  /** The title gives under his feet, and the people below feel it. */
  const land = () => {
    if (title.current) void move(title.current).kick({ scaleY: -3.2 });
    birds(flock.current).forEach((b, i) => void move(b).to({ y: 0 }, { spring: 'bouncy', velocity: { y: -150 }, delay: i * 26 }));
  };
  const jump = () => {
    if (yeti.current) void hop(yeti.current, 1.1);
    landing.current = setTimeout(land, AIR);
  };
  useStretchPull(scroller, content, refresh, {
    stretch: (p) => {
      // The space above the title differs between phones.
      if (pulled.current === undefined) floor.current = (parseFloat(getComputedStyle(header.current!).paddingTop) || 0) + STAND;
      pulled.current = p;
      if (found) setFound(null);
      if (stage.current) move(stage.current).set({ y: Math.min(1, p) * floor.current });
      if (yeti.current) move(yeti.current).set({ y: 0, scaleY: 1 + Math.max(0, p - 1) * 0.12 });
    },
    release: (yes) => {
      pulled.current = undefined;
      if (!yes) return void (yeti.current && move(yeti.current).to({ scaleY: 1 }));
      if (stage.current) void move(stage.current).to({ y: floor.current });
      rest();
      if (calm()) return;
      jump();
      jumping.current = setInterval(jump, JUMP);
    },
    result: (n) => {
      clearInterval(jumping.current);
      setFound(n ? `${n} new` : 'Nothing new yet');
      setReaction((r) => ({ pose: n ? 'happy' : 'shrug', n: r.n + 1 }));
      if (!n && yeti.current) void wobble(yeti.current);
    },
    leave: () => {
      if (stage.current) void move(stage.current).to({ y: 0 }, { spring: 'gentle' });
    },
    settled: () => setFound(null),
  });

  const people = useMemo(() => {
    const seen = new Map<string, string>();
    for (const i of items.slice(0, 40)) {
      const by = i.repost?.pubkey ?? i.event?.pubkey;
      if (by && !seen.has(by)) seen.set(by, i.id);
      if (seen.size === 6) break;
    }
    return [...seen];
  }, [items]);

  return (
    <>
      <div className={css['bar']} data-on={bar ? '' : undefined}>
        <span aria-hidden="true">Following</span>
        <div className={css['barTools']}>{tools}</div>
      </div>
      <div ref={scroller} className={css['list']} data-scroller="">
        <div ref={content}>
          <header ref={header} className={css['header']} data-part="header">
            <div ref={stage} className={css['stage']}>
              <div ref={yeti} className={css['yeti']}>
                <Mascot size={104} pull={pulled} react={reaction} pokeable={false} />
              </div>
              <span role="status" className={css['found']}>
                <span ref={words}>{found}</span>
              </span>
            </div>
            <div className={css['title']} data-away={bar ? '' : undefined}>
              <h1 ref={title} aria-hidden="true">Following</h1>
              {tools}
            </div>
            <div ref={flock} className={css['flock']} data-noswipe="">
              {people.map(([pubkey, id]) => (
                <Bird key={pubkey} pubkey={pubkey} latest={id} onPick={() => flyTo(id)} />
              ))}
            </div>
          </header>
          <div ref={list} className={css['rows']} style={{ height: layout.total }}>
            {items.slice(from, to).map((i) => {
              const y = layout.top(i.id)!;
              return (
                <div key={i.id} ref={watch} data-row={i.id} data-chosen={i.id === cursor ? '' : undefined} className={css['row']} style={{ transform: `translate3d(0,${y}px,0)` }}>
                  <div>
                    <Item item={i} />
                  </div>
                </div>
              );
            })}
          </div>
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
      </div>
    </>
  );
}

const birds = (flock: HTMLElement | null) => [...(flock?.querySelectorAll<HTMLElement>('[data-bird]') ?? [])];
/** People lean into the scroll and duck behind the edge as the header leaves. */
function lean(flock: HTMLElement | null, speed: number, duck = 0) {
  if (calm()) return;
  const tilt = Math.max(-13, Math.min(13, speed * -9));
  birds(flock).forEach((b, i) => void move(b).to({ rotate: tilt, y: duck * 26, scaleX: 1, scaleY: 1, x: 0 }, { spring: 'bouncy', delay: speed ? 0 : i * 18 }));
}

const Item = memo(function Item({ item }: { item: TimelineItem }) {
  const note = useEvent(item.id) ?? item.event;
  if (!note) return <div className={css['waiting']} />;
  return <NoteRow note={note} {...(item.repost ? { repostedBy: item.repost.pubkey } : {})} />;
});

const Bird = memo(function Bird({ pubkey, latest, onPick }: { pubkey: string; latest: string; onPick(): void }) {
  const { name } = useProfile(pubkey);
  const ref = useRef<HTMLSpanElement>(null);
  const before = useRef(latest);
  // They have posted: a hop on the edge.
  useEffect(() => {
    if (before.current !== latest && ref.current) void hop(ref.current, 1.5);
    before.current = latest;
  }, [latest]);
  // New on the edge: climb up from behind it.
  useLayoutEffect(() => {
    if (ref.current && !calm()) void move(ref.current).set({ y: 54 }).to({ y: 0 }, { spring: 'bouncy' });
  }, []);
  return (
    <Pressable
      className={css['bird']}
      aria-label={`Latest note from ${name}`}
      onClick={() => {
        if (ref.current) void hop(ref.current, 1.6);
        onPick();
      }}
    >
      <span ref={ref} data-bird="" style={{ display: 'block', transformOrigin: '50% 100%' }}>
        <Avatar pubkey={pubkey} size={50} perched />
      </span>
    </Pressable>
  );
}, (a, b) => a.pubkey === b.pubkey && a.latest === b.latest);
