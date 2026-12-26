import { useState, type ReactNode } from 'react';
import { links } from '@/app';
import { client, Kind, parseContent, useEvent, useMutedEntries, useOwnKnown, type MutedEntry } from '@/nostr';
import { Button, EmptyState, Footnote, Group, haptic, Heading, Link, PersonRow, Row, Screen, Spinner, TextField, toast, toastError } from '@/ui';
import css from './account.module.css';

/** Everything that is hidden, and how to bring it back. */
export default function MutedScreen() {
  const entries = useMutedEntries();
  const known = useOwnKnown(Kind.Mutes);
  const of = (type: MutedEntry['type']) => entries.filter((e) => e.type === type).reverse();
  const people = of('p');
  const threads = of('e');
  const texts = entries.filter((e) => e.type === 'word' || e.type === 't').reverse();
  const undo = (e: MutedEntry) => {
    haptic();
    const set = (on: boolean) => (e.type === 'p' ? client.actions.setMuted(e.value, on) : client.actions.setMutedEntry(e.type, e.value, on));
    set(false).then(() => toast('No longer muted', { action: { label: 'Undo', run: () => void set(true).catch(toastError) } }), toastError);
  };
  const end = (e: MutedEntry, label: string): ReactNode =>
    e.secret ? (
      <span className={css['quiet']}>Private</span>
    ) : (
      <Button look="soft" aria-label={`Unmute ${label}`} onClick={() => undo(e)}>
        Unmute
      </Button>
    );
  if (!known)
    return (
      <Screen title="Muted">
        <Spinner />
      </Screen>
    );
  return (
    <Screen title="Muted">
      <AddWord />
      {texts.length > 0 && (
        <Group>
          {texts.map((e) => {
            const label = e.type === 't' ? `#${e.value.replace(/^#+/, '')}` : e.value;
            return <Row key={`${e.type}:${e.value}`} title={label} end={end(e, label)} />;
          })}
        </Group>
      )}
      {people.length > 0 && (
        <>
          <Heading>People</Heading>
          <Group>
            {people.map((e) => (
              <PersonRow key={e.value} pubkey={e.value} end={end(e, 'this person')} />
            ))}
          </Group>
        </>
      )}
      {threads.length > 0 && (
        <>
          <Heading>Conversations</Heading>
          <Group>
            {threads.map((e) => (
              <Row key={e.value} title={<Conversation id={e.value} />} end={end(e, 'this conversation')} />
            ))}
          </Group>
        </>
      )}
      {!entries.length && (
        <EmptyState pose="sleep" title="Nothing is muted">
          Mute someone, or a conversation, from the menu of a note.
        </EmptyState>
      )}
      <Footnote>{entries.some((e) => e.secret) ? 'Entries marked Private were muted in another app and can only be changed there. The others are public.' : 'This list is public. Nobody is told that they are on it.'}</Footnote>
    </Screen>
  );
}

function Conversation({ id }: { id: string }) {
  const note = useEvent(id);
  return <Link to={links.note(note ?? { id })}>{(note && parseContent(note).text.slice(0, 90)) || 'A conversation'}</Link>;
}

function AddWord() {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const add = async () => {
    const value = text.trim();
    if (!value.replace(/^#+/, '') || busy) return;
    setBusy(true);
    try {
      await client.actions.setMutedEntry(/^#[^\s#]+$/.test(value) ? 't' : 'word', value, true);
      haptic('success');
      setText('');
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className={css['beside']}
      style={{ padding: '0 14px 14px' }}
      onSubmit={(e) => {
        e.preventDefault();
        void add();
      }}
    >
      <TextField aria-label="Word or #topic to mute" placeholder="Word or #topic" autoCapitalize="none" maxLength={60} value={text} onChange={(e) => setText(e.target.value)} />
      <Button type="submit" disabled={busy || !text.trim()}>
        Mute
      </Button>
    </form>
  );
}
