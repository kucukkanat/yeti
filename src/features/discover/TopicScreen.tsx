import { useEffect, useRef } from 'react';
import { links, nav, useRoute } from '@/app';
import { useTimeline } from '@/nostr';
import { Button, EmptyState, NoteRow, Pressable, Screen, scrollToTop, Spinner } from '@/ui';
import css from './discover.module.css';
import { Bones } from './parts.tsx';
import { worthReading } from './search.ts';

/** Recent notes about one topic, from everyone. */
export default function TopicScreen() {
  const tag = useRoute<{ tag: string }>().params.tag.toLowerCase();
  const { timeline, state } = useTimeline(`topic:${tag}`, { filter: { kinds: [1], '#t': [tag] }, accept: worthReading });
  const body = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!end.current || !timeline) return;
    const o = new IntersectionObserver(([x]) => x?.isIntersecting && timeline.loadMore(), { rootMargin: '900px' });
    o.observe(end.current);
    return () => o.disconnect();
    // Looking again after each page covers pages that are shorter than the screen.
  }, [timeline, state.items.length]);
  const write = () => nav.push(links.compose({ text: `\n\n#${tag}` }));
  return (
    <Screen title={`#${tag}`} bodyRef={body} action={<Button onClick={write}>Write</Button>}>
      {state.newCount > 0 && (
        <Pressable
          className={css['more']}
          onClick={() => {
            timeline?.showNew();
            scrollToTop(body.current);
          }}
        >
          Show {state.newCount} new {state.newCount === 1 ? 'note' : 'notes'}
        </Pressable>
      )}
      {state.items.map((i) => i.event && <NoteRow key={i.id} note={i.event} />)}
      {!state.items.length &&
        (state.status === 'loading' ? (
          <div style={{ padding: '0 var(--gutter)' }}>
            <Bones rows={5} />
          </div>
        ) : (
          <EmptyState pose={state.offline ? 'sleep' : 'search'} title={state.offline ? 'You are offline' : 'Quiet in here'} {...(state.offline ? {} : { action: <Button onClick={write}>Write the first note</Button> })}>
            {state.offline ? 'Notes appear when you have a connection.' : `Nobody has written about ${tag} lately.`}
          </EmptyState>
        ))}
      {state.loadingMore && <Spinner label="Loading older notes" />}
      <div ref={end} />
    </Screen>
  );
}
