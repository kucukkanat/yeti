import { useState } from 'react';
import { links, nav } from '@/app';
import { client } from '@/nostr';
import { Avatar, Button, EmptyState, Footnote, Group, haptic, Icon, Row, Screen, Spinner, TextField, toastError, useMySets } from '@/ui';
import css from './library.module.css';

/** The person's own lists of people. Each has a feed of its own. */
export default function ListsScreen() {
  const { sets, ready } = useMySets();
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const create = async () => {
    if (!title.trim() || busy) return;
    setBusy(true);
    try {
      const e = await client.actions.createSet(title);
      haptic('success');
      setTitle('');
      nav.push(links.list(e.pubkey, e.tags[0]![1]!));
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Screen title="Lists">
      <form
        className={css['add']}
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <TextField aria-label="Name of a new list" placeholder="New list" maxLength={60} value={title} onChange={(e) => setTitle(e.target.value)} />
        <Button type="submit" disabled={!title.trim() || busy}>
          Create
        </Button>
      </form>
      {sets.length > 0 && (
        <Group>
          {sets.map((s) => (
            <Row
              key={s.d}
              to={links.list(s.author, s.d)}
              start={
                <span className={css['faces']}>
                  {s.people.slice(0, 3).map((p) => (
                    <Avatar key={p} pubkey={p} size={32} />
                  ))}
                  {!s.people.length && <Icon name="list" />}
                </span>
              }
              title={s.title}
              sub={s.people.length === 1 ? '1 person' : `${s.people.length} people`}
              end={<Icon name="forward" size={20} />}
            />
          ))}
        </Group>
      )}
      {!sets.length &&
        (ready ? (
          <EmptyState pose="search" title="No lists yet">
            Make one for neighbours, news or cats, and read it on its own.
          </EmptyState>
        ) : (
          <Spinner />
        ))}
      <Footnote>Lists are public. Anyone can see who is on them.</Footnote>
    </Screen>
  );
}
