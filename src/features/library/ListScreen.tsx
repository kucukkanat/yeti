import { useEffect, useRef, useState } from 'react';
import { links, nav, useRoute } from '@/app';
import { client, Kind, parseEntity, readSet, useEvents, useMe, useTimeline, type PeopleSet, type NostrEvent } from '@/nostr';
import { ActionSheet, Button, EmptyState, Footnote, Group, haptic, IconButton, NoteRow, PersonRow, Pressable, Screen, scrollToTop, Spinner, TextField, toast, toastError, useScreen } from '@/ui';
import css from './library.module.css';

/** The notes of the people on one list. */
export default function ListScreen() {
  const e = parseEntity(useRoute<{ id: string }>().params.id);
  const at = e?.type === 'address' && e.kind === Kind.FollowSet ? e : null;
  const { events, ready } = useEvents(at && { kinds: [at.kind], authors: [at.pubkey], '#d': [at.identifier] }, at?.relays);
  const event = events[0];
  if (event) return <Feed event={event} />;
  return (
    <Screen title="List">
      {!at ? (
        <EmptyState pose="grump" title="This link is broken" />
      ) : ready ? (
        <EmptyState pose="search" title="List not found">
          It may have been deleted, or its server is not answering.
        </EmptyState>
      ) : (
        <Spinner />
      )}
    </Screen>
  );
}

function Feed({ event }: { event: NostrEvent }) {
  const set = readSet(event);
  const mine = useMe() === set.author;
  const { timeline, state } = useTimeline(`list:${set.author}:${set.d}`, set.people.length ? { filter: { kinds: [1, 6, 1068], authors: set.people } } : null);
  const body = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!end.current || !timeline) return;
    const o = new IntersectionObserver(([x]) => x?.isIntersecting && timeline.loadMore(), { rootMargin: '900px' });
    o.observe(end.current);
    return () => o.disconnect();
    // Looking again after each page covers pages that are shorter than the screen.
  }, [timeline, state.items.length]);
  const people = () => nav.present(<Members at={{ pubkey: set.author, d: set.d }} />, 'People on this list');
  const remove = async () => {
    try {
      await client.actions.remove([event]);
      nav.back();
      toast('List deleted');
    } catch (e) {
      toastError(e);
    }
  };
  const more = () =>
    nav.present(
      <ActionSheet
        title={set.title}
        actions={[
          { label: 'People', detail: set.people.length === 1 ? '1 person' : `${set.people.length} people`, icon: 'person', run: people },
          ...(mine
            ? [
                { label: 'Rename', icon: 'write' as const, run: () => nav.present(<Rename set={set} />, 'Rename') },
                { label: 'Delete list', detail: 'You still follow the people on it', icon: 'trash' as const, danger: true, run: () => void remove() },
              ]
            : []),
        ]}
      />,
      'List options',
    );
  return (
    <Screen title={set.title} bodyRef={body} action={<IconButton icon="more" label="More" onClick={more} />}>
      {!set.people.length ? (
        <EmptyState pose="search" title="Nobody on this list" {...(mine ? { action: <Button onClick={() => nav.push(links.discover)}>Find people</Button> } : {})}>
          {mine ? 'Open someone’s profile and choose Add to a list.' : 'Whoever made it has not added anyone.'}
        </EmptyState>
      ) : (
        <>
          {state.newCount > 0 && (
            <Pressable
              className={css['new']}
              onClick={() => {
                timeline?.showNew();
                scrollToTop(body.current);
              }}
            >
              Show {state.newCount} new {state.newCount === 1 ? 'note' : 'notes'}
            </Pressable>
          )}
          {state.items.map((i) => i.event && <NoteRow key={i.id} note={i.event} {...(i.repost ? { repostedBy: i.repost.pubkey } : {})} />)}
          {!state.items.length && (state.status === 'loading' ? <Spinner /> : <EmptyState pose={state.offline ? 'cable' : 'sleep'} title={state.offline ? 'You are offline' : 'No notes yet'} />)}
          {state.loadingMore && <Spinner label="Loading older notes" />}
          <div ref={end} />
        </>
      )}
    </Screen>
  );
}

function Members({ at }: { at: { pubkey: string; d: string } }) {
  const { events } = useEvents({ kinds: [Kind.FollowSet], authors: [at.pubkey], '#d': [at.d] });
  const mine = useMe() === at.pubkey;
  const [busy, setBusy] = useState<string>();
  const people = events[0] ? readSet(events[0]).people : [];
  const drop = (p: string) => {
    haptic();
    setBusy(p);
    client.actions
      .setInSet(at.d, p, false)
      .catch(toastError)
      .finally(() => setBusy(undefined));
  };
  return (
    <Screen title="People" dismiss="Done">
      <Group>
        {people.map((p) => (
          <PersonRow
            key={p}
            pubkey={p}
            {...(mine
              ? {
                  end: (
                    <Button look="soft" disabled={busy !== undefined} onClick={() => drop(p)}>
                      Remove
                    </Button>
                  ),
                }
              : {})}
          />
        ))}
      </Group>
      {!people.length && <Footnote>Nobody is on this list.</Footnote>}
    </Screen>
  );
}

function Rename({ set }: { set: PeopleSet }) {
  const { close } = useScreen();
  const [title, setTitle] = useState(set.title);
  const [busy, setBusy] = useState(false);
  return (
    <Screen title="Rename">
      <form
        className={css['add']}
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim() || busy) return;
          setBusy(true);
          client.actions.renameSet(set.d, title).then(close, (x: unknown) => {
            toastError(x);
            setBusy(false);
          });
        }}
      >
        <TextField aria-label="Name" data-autofocus="" maxLength={60} value={title} onChange={(e) => setTitle(e.target.value)} />
        <Button type="submit" disabled={!title.trim() || busy}>
          Save
        </Button>
      </form>
    </Screen>
  );
}
