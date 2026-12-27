import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { links } from '@/app';
import { createStore, useStore } from '@/lib/store';
import { shortTime } from '@/lib/time';
import { parseContent, useContacts, useMe, type NostrEvent } from '@/nostr';
import { Avatar, Dot, EmptyState, Group, Heading, Icon, Link, Mine, move, Name, RichText, Row, Screen, Spinner, useScreen } from '@/ui';
import type { Entry, Happening } from './activity';
import { currentActivity, type ActivityState } from './activity-feed';
import css from './activity.module.css';
import { useStretchPull } from './useStretchPull';

const WAITING = createStore<ActivityState>({ entries: [], ready: false, offline: false, seenAt: Infinity, end: false });
const PART = 40;

/** Replies, mentions, likes, reposts and new followers. */
export default function ActivityScreen() {
  const feed = useStore(currentActivity);
  const { entries, ready, offline, seenAt, end } = useStore(feed?.state ?? WAITING);
  const { active } = useScreen();
  const me = useMe();
  const contacts = useContacts();
  const [limit, setLimit] = useState(PART);
  const [busy, setBusy] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const tail = useRef<HTMLDivElement>(null);

  // What was new when the screen was opened stays marked as new until it is left.
  const [mark, setMark] = useState(seenAt);
  const [was, setWas] = useState(false);
  if (active !== was || (mark === Infinity && seenAt !== Infinity)) {
    setWas(active);
    setMark(seenAt);
  }
  const newest = entries[0]?.at;
  useEffect(() => {
    if (!active || !feed || seenAt === Infinity) return;
    const seen = () => {
      if (document.visibilityState === 'visible') feed.markSeen();
    };
    const t = setTimeout(seen, 700);
    document.addEventListener('visibilitychange', seen);
    return () => {
      clearTimeout(t);
      document.removeEventListener('visibilitychange', seen);
    };
    // New entries while looking count as seen too.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, feed, newest, seenAt === Infinity]);

  const more = limit < entries.length || (!end && ready && entries.length > 0);
  useEffect(() => {
    if (!tail.current || !feed) return;
    const o = new IntersectionObserver(
      ([e]) => {
        if (!e?.isIntersecting) return;
        setLimit((n) => n + PART);
        if (limit >= entries.length) void feed.older();
      },
      { root: body.current, rootMargin: '500px' },
    );
    o.observe(tail.current);
    return () => o.disconnect();
  }, [feed, limit, entries.length]);

  const refresh = async () => {
    const before = entries[0]?.key;
    setBusy(true);
    await feed?.refresh().finally(() => setBusy(false));
    const now = feed?.state.get().entries ?? [];
    return Math.max(0, now.findIndex((e) => e.key === before));
  };
  useStretchPull(body, body, refresh, { stretch: () => undefined, release: () => undefined, result: () => undefined, settled: () => undefined });

  const fresh = entries.filter((e) => e.at > mark);
  const rest = entries.slice(fresh.length, limit);
  const list = (items: Entry[], isNew: boolean) => (
    <Group>
      {items.map((e) => (
        <EntryRow key={e.key} entry={e} fresh={isNew} />
      ))}
    </Group>
  );
  return (
    <Screen title="Activity" bodyRef={body} action={busy && <Spinner label="Checking for new activity" />}>
      {!entries.length &&
        (!ready ? (
          <Spinner />
        ) : (
          <EmptyState
            pose={offline ? 'cable' : 'sleep'}
            title={offline ? 'You are offline' : 'All quiet'}
            action={
              !offline && (
                <Link to={contacts.length ? links.compose() : links.discover} className={css['start']}>
                  {contacts.length ? 'Write a note' : 'Find people'}
                </Link>
              )
            }
          >
            {offline ? 'Replies and likes appear when you have a connection.' : 'Replies, mentions and likes show up here.'}
          </EmptyState>
        ))}
      {fresh.length > 0 && (
        <>
          <Heading>New</Heading>
          {list(fresh, true)}
          {rest.length > 0 && <Heading>Earlier</Heading>}
        </>
      )}
      {rest.length > 0 && list(rest, false)}
      {me && more && <div ref={tail}>{entries.length > PART && <Spinner />}</div>}
    </Screen>
  );
}

const WORDS: Record<Happening, string> = {
  reply: 'replied to you',
  also: 'replied in your conversation',
  mention: 'mentioned you',
  quote: 'quoted you',
  like: 'liked your note',
  repost: 'reposted your note',
  follow: 'followed you',
};

const phrase = ({ what, onReply, emoji }: Entry) => {
  const words = emoji ? 'reacted to your note' : WORDS[what];
  return onReply ? words.replace('your note', 'your reply') : words;
};

const EntryRow = memo(function EntryRow({ entry, fresh }: { entry: Entry; fresh: boolean }) {
  const { people, what, words } = entry;
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (fresh && ref.current) void move(ref.current).set({ scale: 0.4, rotate: -20 }).to({ scale: 1, rotate: 0 }, { spring: 'bouncy' });
  }, [fresh]);
  const others = people.length - 1;
  return (
    <Row
      align="top"
      to={entry.note ? links.note(entry.note) : links.profile(people[0]!)}
      start={
        <span ref={ref} className={css['face']}>
          <Avatar pubkey={people[0]!} size={40} />
          {(what === 'like' || what === 'repost') && (
            <span className={css['sign']} data-what={what}>
              {entry.emoji ? <Mine reaction={entry.emoji} size={14} /> : <Icon name={what} size={13} stroke={2.6} filled={what === 'like'} />}
            </span>
          )}
        </span>
      }
      title={
        <>
          <Name pubkey={people[0]!} />
          {others === 1 && (
            <>
              {' and '}
              <Name pubkey={people[1]!} />
            </>
          )}
          {others > 1 && ` and ${others} others`} <span className={css['what']}>{phrase(entry)}</span>
        </>
      }
      {...(words ? { sub: <Words note={words} quiet={what === 'like' || what === 'repost'} /> } : {})}
      end={
        <>
          {shortTime(entry.at)}
          {fresh && <Dot label="New" />}
        </>
      }
    />
  );
});
function Words({ note, quiet }: { note: NostrEvent; quiet: boolean }) {
  const content = parseContent(note);
  return (
    <span className={css['words']} data-quiet={quiet ? '' : undefined}>
      {content.tokens.length + content.topics.length ? <RichText content={content} interactive={false} /> : content.media.length ? (content.media[0]!.alt ?? 'A picture') : 'A note'}
    </span>
  );
}
