import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { links, nav, useShortcuts } from '@/app';
import { client, useContacts, useListsReady, useListsTrouble, useMe, useTimeline, type NostrEvent, type TimelineItem } from '@/nostr';
import { authorColor, celebrate, EmptyState, haptic, IconButton, like, Link, move, NoteMenu, Pressable, reducedMotion, repost, Screen, setPref, shadeOf, tintBar, useFeedMode, usePrefs, useScreen, useTabReselect } from '@/ui';
import { Cheer } from './Cheer';
import { Deck } from './Deck';
import { Fan, type FanHandle } from './Fan';
import css from './home.module.css';
import { RowLayout } from './layout';
import { morph, snapshot, type Snapshot } from './morph';
import { Perched } from './Perched';
import type { FeedView, Place } from './place';
import { isShaded } from './shade';
import { Skeleton } from './Skeleton';
import type { CardGestures } from './useCardGestures';

const isDark = () => document.documentElement.dataset['theme'] === 'dark';

/** The feed of people you follow, newest first, in two shapes that share one place in the list. */
export default function HomeScreen() {
  const me = useMe();
  const contacts = useContacts();
  const ready = useListsReady();
  const trouble = useListsTrouble();
  const mode = useFeedMode();
  usePrefs();
  const options = useMemo(() => (me && ready ? { filter: { kinds: [1, 6, 1068], authors: [...contacts, me] } } : null), [me, ready, contacts]);
  const { timeline, state } = useTimeline(`home:${me}`, options);
  const place = useRef<Place>({ id: undefined }).current;
  /** What the reader sees while the yeti looks for new notes. They come in when he has found them. */
  const [frozen, setFrozen] = useState<{ of: typeof timeline; state: typeof state }>();
  const reveal = useCallback(() => {
    // Without a place to keep, the newest note is shown.
    if (frozen) place.id = undefined;
    setFrozen(undefined);
  }, [frozen, place]);
  const seen = frozen && frozen.of === timeline ? frozen.state : state;
  const { items } = seen;

  const root = useRef<HTMLDivElement>(null);
  const view = useRef<FeedView>(null);
  const layout = useRef<RowLayout>(undefined);
  layout.current ??= new RowLayout();
  const [current, setCurrent] = useState<TimelineItem>();
  const [index, setIndex] = useState(0);
  const atTop = index === 0;
  const [fan, setFan] = useState<{ note: NostrEvent; x: number; y: number }>();
  const fanRef = useRef<FanHandle>(null);

  // Mode switch: remember what the note looked like, let the other shape render, then morph between them.
  const [shown, setShown] = useState(mode);
  const before = useRef<Snapshot>(undefined);
  /** Taken before the change when it starts here: afterwards the old shape would have to be laid out once more in the new look. */
  const taken = useRef<Snapshot>(undefined);
  const { active } = useScreen();
  if (shown !== mode) {
    // Also runs when the mode is changed in settings; the feed is still in the document then.
    before.current = taken.current ?? (active && root.current ? snapshot(root.current, place.id) : undefined);
    taken.current = undefined;
    setShown(mode);
  }
  useLayoutEffect(() => {
    const s = before.current;
    before.current = undefined;
    // Lists measure themselves right after this; wait for that, but not for the next frame.
    if (s && root.current) queueMicrotask(() => root.current && morph(root.current, s, shown));
  }, [shown]);
  const switchMode = useCallback(() => {
    haptic();
    taken.current = root.current ? snapshot(root.current, place.id) : undefined;
    setPref('feedMode', document.documentElement.dataset['mode'] === 'deck' ? 'perched' : 'deck');
  }, [place]);

  const onCurrent = useCallback(
    (item: TimelineItem | undefined, index: number) => {
      setCurrent(item);
      setIndex(index);
      if (item) timeline?.setAnchor(item.at);
    },
    [timeline],
  );
  const onMore = useCallback(() => void timeline?.loadMore(), [timeline]);
  const refresh = useCallback(async () => {
    if (!timeline) return 0;
    const known = new Set(timeline.state.get().items.map((i) => i.id));
    setFrozen({ of: timeline, state: timeline.state.get() });
    await timeline.refresh();
    return timeline.state.get().items.filter((i) => !known.has(i.id)).length;
  }, [timeline]);
  const showNew = () => {
    haptic();
    timeline?.showNew();
    // The new notes are in after this render; the reader's note is still in place, so the trip starts there.
    requestAnimationFrame(() => view.current?.toTop());
  };
  useTabReselect(() => {
    if (atTop && state.newCount) showNew();
    else view.current?.toTop();
  });

  const chosen = () => client.store.get(view.current?.selected() ?? '');
  useShortcuts(
    {
      next: () => view.current?.step(1),
      previous: () => view.current?.step(-1),
      pageDown: () => view.current?.page(1),
      pageUp: () => view.current?.page(-1),
      open: () => {
        const note = chosen();
        if (note) nav.push(links.note(note));
      },
      reply: () => {
        const note = chosen();
        if (note) nav.push(`${links.note(note)}?reply=1`);
      },
      like: () => {
        const note = chosen();
        if (!note) return;
        const r = root.current?.querySelector(`[data-note="${note.id}"] button[aria-label^="Like"]`)?.getBoundingClientRect();
        like(note, !client.noteStats(note.id).liked, r && [r.left + 24, r.top + r.height / 2]);
      },
    },
    active,
  );

  const lift = (id: string) => root.current?.querySelector<HTMLElement>(`[data-note="${id}"]`)?.closest<HTMLElement>('[data-nudge]');
  const gestures: CardGestures = {
    open: (id) => {
      const note = client.store.get(id);
      if (note) nav.push(links.note(note));
    },
    love: (id, x, y) => {
      const note = client.store.get(id);
      if (!note) return;
      const el = lift(id);
      if (el) void move(el).kick({ scale: 1.1 });
      if (client.noteStats(id).liked) celebrate(x, y, note.pubkey);
      else like(note, true, [x, y]);
    },
    hold: (id, x, y) => {
      const note = client.store.get(id);
      if (!note) return;
      const el = lift(id);
      if (el) void move(el).to({ scale: 0.955 }, { spring: 'bouncy' });
      setFan({ note, x, y });
    },
    holdMove: (x, y) => fanRef.current?.over(x, y),
    holdEnd: (x, y) => fanRef.current?.release(x, y),
    ...(mode === 'deck'
      ? {
          pinch: (r: number) => {
            const el = place.id && lift(place.id);
            if (el && !reducedMotion()) move(el).set({ scale: Math.max(0.55, Math.min(1.04, 0.4 + r * 0.6)) });
          },
          pinchEnd: (r: number) => {
            const el = place.id && lift(place.id);
            if (r < 0.78) switchMode();
            else if (el) void move(el).to({ scale: 1 }, { spring: 'bouncy' });
          },
        }
      : {
          pinch: () => undefined,
          pinchEnd: (r: number) => {
            if (r > 1.3) switchMode();
          },
        }),
  };
  const closeFan = () => {
    const el = fan && lift(fan.note.id);
    if (el) void move(el).to({ scale: 1 }, { spring: 'bouncy' });
    setFan(undefined);
  };

  // The person on screen colours the edges of the app.
  const author = current?.event?.pubkey;
  const own = author ? authorColor(author) : undefined;
  const color = own && mode === 'deck' ? (isShaded(items, index) ? shadeOf(own) : own)[isDark() ? 'dark' : 'light'] : undefined;
  useEffect(() => {
    tintBar(color);
    return () => tintBar(undefined);
  }, [color]);
  const statusBar = !items.length ? 'var(--bg)' : mode === 'perched' ? 'var(--header)' : (color ?? 'var(--home)');

  const tools = (
    <>
      {seen.newCount > 0 && <NewPill key={mode} count={seen.newCount} onClick={showNew} />}
      <IconButton icon={mode === 'deck' ? 'list' : 'deck'} label={mode === 'deck' ? 'Show as a list' : 'Show one at a time'} className={css['switch']} onClick={switchMode} />
    </>
  );
  const shared = { state: seen, place, onCurrent, onMore, refresh, reveal, gestures, ref: view };

  return (
    <Screen title="Following" header={false} scroll={false} background={items.length ? 'var(--home)' : 'var(--bg)'} statusBar={statusBar}>
      <h1 className="sr-only">Following</h1>
      <div ref={root} className={css['root']} data-shape={mode}>
        {!items.length ? (
          !ready && trouble?.offline ? (
            <Nothing offline alone={false} />
          ) : !ready && trouble ? (
            <Unknown servers={trouble.silent} />
          ) : state.status === 'loading' ? (
            <Skeleton mode={mode} />
          ) : (
            <Nothing offline={state.offline} alone={!contacts.length} />
          )
        ) : shown === 'deck' ? (
          <>
            <div className={css['wash']} style={color ? { background: `color-mix(in srgb, ${color} 22%, var(--home))` } : undefined} />
            <Deck {...shared} />
            <div className={css['corner']}>{tools}</div>
          </>
        ) : (
          <Perched {...shared} layout={layout.current} tools={tools} />
        )}
        <Cheer />
      </div>
      {fan && (
        <Fan
          ref={fanRef}
          {...fan}
          onClose={closeFan}
          items={({ liked, reposted }) => [
            { label: 'Reply', icon: 'reply', run: () => nav.push(`${links.note(fan.note)}?reply=1`) },
            { label: liked ? 'Unlike' : 'Like', icon: 'like', on: liked, run: (at) => like(fan.note, !liked, at) },
            { label: reposted ? 'Undo' : 'Repost', icon: 'repost', run: () => repost(fan.note, !reposted, () => nav.push(links.compose({ quote: fan.note }))) },
            { label: 'More', icon: 'more', run: () => nav.present(<NoteMenu note={fan.note} />, 'Note options') },
          ]}
        />
      )}
    </Screen>
  );
}

function NewPill({ count, onClick }: { count: number; onClick(): void }) {
  const ref = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (ref.current) void move(ref.current).set({ scale: 0.3, y: -30, opacity: 0 }).to({ scale: 1, y: 0, opacity: 1 }, { spring: 'bouncy' });
  }, []);
  const first = useRef(count);
  useEffect(() => {
    if (first.current !== count && ref.current) void move(ref.current).kick({ scale: 3 });
    first.current = count;
  }, [count]);
  return (
    <Pressable ref={ref} className={css['pill']} data-pill="" onClick={onClick} aria-live="polite">
      {count > 99 ? '99+' : count} new
    </Pressable>
  );
}

/** Who this person follows cannot be found out yet. Saying "nobody" would be wrong. */
function Unknown({ servers }: { servers: readonly string[] }) {
  const names = servers.map((u) => u.replace(/^wss?:\/\//, '')).join(', ');
  return (
    <div className={css['center']}>
      <EmptyState
        pose="shrug"
        title="Your list has not loaded"
        action={
          <Link to={links.connections} className={css['find']}>
            Check connections
          </Link>
        }
      >
        The list of people you follow is kept at {names || 'one of your connections'}, and there is no answer from there. We keep trying.
      </EmptyState>
    </div>
  );
}

function Nothing({ offline, alone }: { offline: boolean; alone: boolean }) {
  return (
    <div className={css['center']}>
      {offline ? (
        <EmptyState pose="cable" title="You are offline">
          Notes appear when you have a connection.
        </EmptyState>
      ) : (
        <EmptyState
          pose="search"
          title={alone ? 'Nobody here yet' : 'Nothing here yet'}
          action={
            <Link to={links.discover} className={css['find']}>
              Find people
            </Link>
          }
        >
          {alone ? 'Follow a few people and their notes show up here.' : 'The people you follow have not posted yet.'}
        </EmptyState>
      )}
    </div>
  );
}
