import { useDeferredValue, useState } from 'react';
import { links } from '@/app';
import { Group, Heading, Icon, Row, Screen } from '@/ui';
import css from './discover.module.css';
import { useIdeas, useSearch } from './hooks.ts';
import { Bones, PackCard, PersonRow, TopicRow } from './parts.tsx';
import { SearchResults } from './Results.tsx';
import { SearchField } from './SearchField.tsx';

/** Packs, topics and people worth following. Typing swaps them for results in place. */
export default function DiscoverScreen() {
  const [input, setInput] = useState('');
  const ideas = useIdeas();
  // Going through everyone known here takes longer than a letter may take to appear.
  const looked = useDeferredValue(input);
  const found = useSearch(looked, ideas);
  return (
    <Screen title="Discover">
      <SearchField value={input} onChange={setInput} />
      {found.query.type !== 'empty' ? (
        <SearchResults found={found} input={looked} />
      ) : (
        <>
          {ideas.packs.length > 0 && (
            <section className={css['packs']} aria-label="Follow packs">
              {ideas.packs.map((p) => (
                <PackCard key={p.id} pack={p} />
              ))}
            </section>
          )}
          <Heading>Read</Heading>
          <Group>
            <Row to={links.articles} start={<Icon name="article" />} title="Articles" sub="From the people you follow" end={<Icon name="forward" size={18} />} />
          </Group>
          <Heading>Topics</Heading>
          <Group>
            {ideas.topics.map((t) => (
              <TopicRow key={t.tag} topic={t} />
            ))}
          </Group>
          {(ideas.people.length > 0 || !ideas.ready) && (
            <>
              <Heading>People</Heading>
              <Group>{ideas.people.length ? ideas.people.map((s) => <PersonRow key={s.pubkey} pubkey={s.pubkey} friends={s.friends} />) : <Bones rows={4} />}</Group>
            </>
          )}
        </>
      )}
    </Screen>
  );
}
