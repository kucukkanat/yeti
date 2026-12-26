import { useState } from 'react';
import { links, pathForEntity } from '@/app';
import type { Entity } from '@/nostr';
import { client } from '@/nostr';
import { EmptyState, Footnote, Group, Heading, Icon, NoteRow, Pressable, Quote, Row, Spinner } from '@/ui';
import css from './discover.module.css';
import type { Results } from './hooks.ts';
import { Bones, PersonRow, TopicRow } from './parts.tsx';

const FEW = 5;

/** What a search found, or how it is going. `found` holds the answer for one input; nothing is remembered between inputs. */
export function SearchResults({ found, input }: { found: Results; input: string }) {
  const [all, setAll] = useState('');
  const { query, people, notes, topics, echo, lookup, status } = found;
  if (query.type === 'secret')
    return (
      <EmptyState pose="shrug" title="That is an account key">
        Nothing was sent. Clear it from here, and only ever paste it where you sign in.
      </EmptyState>
    );
  if (query.type === 'entity') return <Pasted entity={query.entity} input={input} />;

  const owner = lookup?.state === 'found' ? lookup.pubkey : undefined;
  const others = people.filter((p) => p !== owner);
  const shown = all === input ? others : others.slice(0, FEW);
  const waiting = status === 'searching' || (query.type === 'address' && !lookup);
  const nothing = !owner && !others.length && !topics.length && !notes.length;

  return (
    <div className={css['results']}>
      {owner && (
        <Group>
          <PersonRow pubkey={owner} />
        </Group>
      )}
      {query.type === 'address' && lookup?.state === 'missing' && <Footnote>Nobody is listed at {query.address.replace(/^_@/, '')}.</Footnote>}
      {query.type === 'address' && lookup?.state === 'unreachable' && !others.length && <Footnote>{query.address.split('@')[1]} did not answer. Ask them for their profile link instead.</Footnote>}
      {topics.length > 0 && query.type === 'topic' && <Topics topics={topics} />}
      {shown.length > 0 && (
        <>
          <Heading>People</Heading>
          <Group>
            {shown.map((p) => (
              <PersonRow key={p} pubkey={p} />
            ))}
          </Group>
          {others.length > shown.length && (
            <Pressable className={css['more']} onClick={() => setAll(input)}>
              Show {others.length - shown.length} more
            </Pressable>
          )}
        </>
      )}
      {topics.length > 0 && query.type !== 'topic' && <Topics topics={topics} />}
      {notes.length > 0 && (
        <>
          <Heading>Notes</Heading>
          {notes.map((n) => (
            <NoteRow key={n.id} note={n} actions={false} />
          ))}
        </>
      )}
      {waiting && (others.length || notes.length ? <Spinner label="Searching" /> : <Group><Bones rows={3} /></Group>)}
      {!waiting && nothing && (
        <div role="status">
          <EmptyState pose="search" title="Nothing found">
            No people or topics match. Try a shorter word.
          </EmptyState>
        </div>
      )}
      {echo && !waiting && (
        <Group>
          <Row title={`Open #${echo}`} to={links.topic(echo)} end={<Icon name="forward" size={18} />} />
        </Group>
      )}
      {!waiting && status === 'local' && <Footnote>Search is not reachable right now, so this is only what is already on this device.</Footnote>}
    </div>
  );
}
const Topics = ({ topics }: { topics: Results['topics'] }) => (
  <>
    <Heading>Topics</Heading>
    <Group>
      {topics.map((t) => (
        <TopicRow key={t.tag} topic={t} />
      ))}
    </Group>
  </>
);

/** A pasted link or id: no searching, just the thing itself. */
function Pasted({ entity, input }: { entity: Entity; input: string }) {
  const path = pathForEntity(input) ?? (entity.type === 'profile' ? links.profile(entity.pubkey) : entity.type === 'event' ? links.note({ id: entity.id, ...(entity.author ? { pubkey: entity.author } : {}) }, entity.relays) : null);
  if (entity.type === 'profile') {
    client.needPerson(entity.pubkey);
    return (
      <div className={css['results']}>
        <Group>
          <PersonRow pubkey={entity.pubkey} />
        </Group>
      </div>
    );
  }
  if (!path)
    return (
      <EmptyState pose="shrug" title="This link leads elsewhere">
        It points to something this app does not show.
      </EmptyState>
    );
  return (
    <div className={css['results']} style={{ paddingInline: entity.type === 'event' ? 22 : 0 }}>
      {entity.type === 'event' ? (
        <Quote id={entity.id} hints={entity.relays} {...(entity.author ? { author: entity.author } : {})} />
      ) : (
        <Group>
          <Row title="Open follow pack" sub="From the link you pasted" to={path} />
        </Group>
      )}
    </div>
  );
}
