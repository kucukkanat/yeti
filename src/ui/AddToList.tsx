import { useMemo, useState } from 'react';
import { useEvents, useMe, useProfile } from '../nostr/hooks.ts';
import { client } from '../nostr/instance.ts';
import { readSet, type PeopleSet } from '../nostr/sets.ts';
import { Kind } from '../nostr/types.ts';
import { Button, Switch, TextField } from './controls.tsx';
import { Footnote, Group, Row, Spinner } from './List.tsx';
import { haptic } from './motion/index.ts';
import { Screen } from './Screen.tsx';
import { toastError } from './Toast.tsx';

/** The signed-in person's lists of people, by name. */
export function useMySets(): { sets: PeopleSet[]; ready: boolean } {
  const me = useMe();
  const { events, ready } = useEvents(me ? { kinds: [Kind.FollowSet], authors: [me] } : null);
  const sets = useMemo(() => events.map(readSet).sort((a, b) => a.title.localeCompare(b.title)), [events]);
  return { sets, ready };
}

const several = (n: number) => (n === 1 ? '1 person' : `${n} people`);

/** A sheet: which of my lists someone is on. */
export function AddToList({ pubkey }: { pubkey: string }) {
  const { name } = useProfile(pubkey);
  const { sets, ready } = useMySets();
  const [title, setTitle] = useState('');
  /** Wanted, until the list says so itself. */
  const [want, setWant] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const toggle = (s: PeopleSet, on: boolean) => {
    haptic();
    setWant((w) => ({ ...w, [s.d]: on }));
    client.actions
      .setInSet(s.d, pubkey, on)
      .catch(toastError)
      .finally(() => setWant(({ [s.d]: _, ...rest }) => rest));
  };
  const create = async () => {
    if (!title.trim() || busy) return;
    setBusy(true);
    try {
      await client.actions.createSet(title, [pubkey]);
      haptic('success');
      setTitle('');
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Screen title={`Lists with ${name}`} dismiss="Done">
      {sets.length > 0 ? (
        <Group>
          {sets.map((s) => (
            <Row key={s.d} title={s.title} sub={several(s.people.length)} end={<Switch label={s.title} checked={want[s.d] ?? s.people.includes(pubkey)} disabled={s.d in want} onChange={(on) => toggle(s, on)} />} />
          ))}
        </Group>
      ) : (
        !ready && <Spinner />
      )}
      <form
        style={{ display: 'flex', gap: 10, padding: '16px 14px 0' }}
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <div style={{ flex: 1, minWidth: 0 }}>
          <TextField aria-label="Name of a new list" placeholder="New list" maxLength={60} value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <Button type="submit" disabled={!title.trim() || busy} style={{ minHeight: 'var(--field-h)' }}>
          Create
        </Button>
      </form>
      <Footnote>Lists are public. Anyone can see who is on them.</Footnote>
    </Screen>
  );
}
