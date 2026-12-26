import { useDeferredValue, useState } from 'react';
import { useRoute } from '@/app';
import { EmptyState, Screen } from '@/ui';
import { useIdeas, useSearch } from './hooks.ts';
import { SearchResults } from './Results.tsx';
import { SearchField } from './SearchField.tsx';

/** Search as a screen of its own, for links from elsewhere in the app. */
export default function SearchScreen() {
  const [input, setInput] = useState(useRoute().query.get('q') ?? '');
  // Going through everyone known here takes longer than a letter may take to appear.
  const looked = useDeferredValue(input);
  const found = useSearch(looked, useIdeas());
  return (
    <Screen title="Search">
      <div style={{ paddingTop: 8 }}>
        <SearchField value={input} onChange={setInput} focus={!input} />
      </div>
      {found.query.type === 'empty' ? (
        <EmptyState pose="search" title="Look for someone">
          Names, topics, words from a note, or a link someone sent you.
        </EmptyState>
      ) : (
        <SearchResults found={found} input={looked} />
      )}
    </Screen>
  );
}
