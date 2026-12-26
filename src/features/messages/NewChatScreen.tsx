import { useEffect, useMemo, useRef, useState } from 'react';
import { nav } from '@/app';
import { createStore, useStore } from '@/lib/store';
import { client, Kind, useContacts, useMe, useProfile, useVerifiedAddress } from '@/nostr';
import { Avatar, Footnote, Group, Heading, Row, Screen, Spinner, TextField } from '@/ui';
import { useConversations } from './hooks';
import css from './messages.module.css';
import { chatPath } from './parts';
import { exactPerson, findPeople, looksLikeAddress, searchRelays } from './people';

/** Changes whenever a profile arrives, so results fill in while the sheet is open. */
function useProfilesVersion() {
  const store = useMemo(() => createStore(0), []);
  useEffect(() => client.store.watch([{ kinds: [Kind.Profile] }], () => store.set((n) => n + 1)), [store]);
  return useStore(store);
}

function Person({ pubkey }: { pubkey: string }) {
  const p = useProfile(pubkey);
  const me = useMe();
  const face = useRef<HTMLSpanElement>(null);
  const sub = useVerifiedAddress(p, face) ?? p.about.split('\n')[0];
  // The sheet closes first, so back from the conversation leads to the list.
  const go = () => nav.popToRoot(() => nav.push(chatPath(pubkey)));
  return <Row start={<span ref={face}><Avatar pubkey={pubkey} size={44} /></span>} title={pubkey === me ? 'Notes to self' : p.name} {...(sub ? { sub } : {})} clip onClick={go} />;
}

export default function NewChatScreen() {
  const [q, setQ] = useState('');
  const query = q.trim();
  const contacts = useContacts();
  const { chats } = useConversations();
  const version = useProfilesVersion();
  const [exact, setExact] = useState<{ for: string; pubkey: string | null }>({ for: '', pubkey: null });
  const [searched, setSearched] = useState('');

  useEffect(() => {
    // Names are needed to sort and search, not only for the rows on screen.
    contacts.slice(0, 500).forEach((p) => client.needPerson(p));
    void client.loadCached({ kinds: [Kind.Profile], limit: 1000 });
  }, [contacts]);

  useEffect(() => {
    if (query.length < 2) return;
    let live = true;
    const t = setTimeout(async () => {
      const person = await exactPerson(query);
      if (!live) return;
      setExact({ for: query, pubkey: person });
      if (!person && !looksLikeAddress(query)) await searchRelays(client, query);
      if (live) setSearched(query);
    }, 260);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [query]);

  const known = useMemo(() => [...new Set([...chats.filter((c) => c.people.length === 1).map((c) => c.key), ...contacts])], [chats, contacts]);
  const found = useMemo(() => {
    void version;
    return findPeople(client, known, query);
  }, [known, query, version]);
  const one = exact.for === query ? exact.pubkey : null;
  const busy = query.length >= 2 && searched !== query && !one;
  const nobody = !one && !found.known.length && !found.others.length;

  return (
    <Screen title="New message">
      <div className={css['searchField']}>
        <TextField data-autofocus="" type="search" enterKeyHint="search" aria-label="Search people" placeholder="Name or address" autoCapitalize="off" autoCorrect="off" autoComplete="off" spellCheck={false} value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {one ? (
        <Group><Person pubkey={one} /></Group>
      ) : (
        <>
          {found.known.length > 0 && <Group>{found.known.map((p) => <Person key={p} pubkey={p} />)}</Group>}
          {found.others.length > 0 && (
            <>
              <Heading>More people</Heading>
              <Group>{found.others.map((p) => <Person key={p} pubkey={p} />)}</Group>
            </>
          )}
        </>
      )}
      {busy && <Spinner label="Searching" />}
      {!busy && nobody && (
        <Footnote>
          {query ? (looksLikeAddress(query) ? 'Nobody was found at that address. Check the spelling.' : 'Nobody was found with that name. You can also paste an address or a profile link.') : 'People you follow show up here. Search to find anyone else.'}
        </Footnote>
      )}
    </Screen>
  );
}
