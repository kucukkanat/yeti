import { useEffect, useRef, useState } from 'react';
import { useRoute } from '@/app';
import { client, Kind, parseEntity, tagValues, useContacts, useMuteVersion, useProfile } from '@/nostr';
import { Button, EmptyState, Footnote, Group, PersonRow, Screen, Spinner } from '@/ui';

const PART = 40;

function usePerson(): string | null {
  const e = parseEntity(useRoute<{ id: string }>().params.id);
  return e?.type === 'profile' ? e.pubkey : null;
}
const Broken = ({ title }: { title: string }) => (
  <Screen title={title}>
    <EmptyState pose="shrug" title="This link is broken" />
  </Screen>
);

/** Long lists are drawn in parts: each row looks a person up. */
function People({ people }: { people: string[] }) {
  const [limit, setLimit] = useState(PART);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!end.current) return;
    const o = new IntersectionObserver(([x]) => x?.isIntersecting && setLimit((n) => n + PART), { rootMargin: '600px' });
    o.observe(end.current);
    return () => o.disconnect();
  }, [limit]);
  return (
    <>
      <Group>
        {people.slice(0, limit).map((p) => (
          <PersonRow key={p} pubkey={p} />
        ))}
      </Group>
      {people.length > limit && <div ref={end} style={{ height: 1 }} />}
    </>
  );
}

export function FollowingScreen() {
  const pubkey = usePerson();
  return pubkey ? <Following pubkey={pubkey} /> : <Broken title="Following" />;
}
function Following({ pubkey }: { pubkey: string }) {
  const people = useContacts(pubkey);
  const { name } = useProfile(pubkey);
  const [late, setLate] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setLate(true), 7000);
    return () => clearTimeout(t);
  }, []);
  return (
    <Screen title="Following">
      {people.length ? <People people={[...people].reverse()} /> : late ? <EmptyState pose="search" title="Nobody found">{name} follows nobody, or the list is not available right now.</EmptyState> : <Spinner />}
    </Screen>
  );
}

/** Follow lists are up to a hundred times the size of a note, so they come in small pages. */
const PAGE = 60;

export function FollowersScreen() {
  const pubkey = usePerson();
  return pubkey ? <Followers key={pubkey} pubkey={pubkey} /> : <Broken title="Followers" />;
}
function Followers({ pubkey }: { pubkey: string }) {
  const [people, setPeople] = useState<string[]>([]);
  const [state, setState] = useState<'busy' | 'more' | 'end' | 'offline'>('busy');
  const until = useRef<number>(undefined);
  const run = useRef(0);
  useMuteVersion();
  const load = async () => {
    const mine = ++run.current;
    const { router, store } = client;
    const relays = [...new Set([...router.defaults, ...router.indexers, ...(router.inbox(pubkey) ?? []).slice(0, 2)])];
    const r = await client.fetch([{ kinds: [Kind.Contacts], '#p': [pubkey], limit: PAGE, ...(until.current ? { until: until.current } : {}) }], { relays, patience: 2500 });
    if (mine !== run.current) return;
    const found = r.events
      .map(({ event }) => event)
      // Someone may have stopped following since that version.
      .filter((e) => tagValues(store.replaceable(Kind.Contacts, e.pubkey) ?? e, 'p').includes(pubkey))
      .sort((a, b) => b.created_at - a.created_at)
      .map((e) => e.pubkey);
    // Goes on where the first relay with a full page stopped, so that nothing is skipped.
    const full = [...r.pages.values()].filter((p) => p.count >= PAGE / 2).map((p) => p.oldest);
    const next = full.length ? Math.max(...full) - 1 : undefined;
    const further = next !== undefined && next < (until.current ?? Infinity);
    until.current = next;
    setPeople((old) => [...new Set([...old, ...found])]);
    setState(!r.answered.length ? 'offline' : further ? 'more' : 'end');
  };
  useEffect(() => {
    const runs = run;
    void load();
    return () => void runs.current++;
    // One person per screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const again = () => {
    setState('busy');
    void load();
  };
  const shown = people.filter((p) => !client.actions.isMuted(p));
  return (
    <Screen title="Followers">
      {shown.length > 0 && <People people={shown} />}
      {state === 'busy' && <Spinner />}
      {state !== 'busy' && !shown.length && (
        <EmptyState pose={state === 'offline' ? 'sleep' : 'search'} title={state === 'offline' ? 'You are offline' : 'No followers found'} {...(state === 'end' ? {} : { action: <Button onClick={again}>Try again</Button> })} />
      )}
      {state === 'more' && shown.length > 0 && (
        <div style={{ display: 'grid', placeItems: 'center', padding: 18 }}>
          <Button look="soft" onClick={again}>
            Show more
          </Button>
        </div>
      )}
      {state !== 'busy' && shown.length > 0 && <Footnote>No server knows everyone, so there may be more.</Footnote>}
    </Screen>
  );
}
