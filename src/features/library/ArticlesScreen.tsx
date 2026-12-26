import { useMemo } from 'react';
import { links, nav, useRoute } from '@/app';
import { client, Kind, parseEntity, useContacts, useEvents, useListsReady, useMuteVersion, useProfile, type Filter } from '@/nostr';
import { Button, EmptyState, Screen, Spinner } from '@/ui';
import { readArticle } from './article.ts';
import { ArticleCard } from './ArticleCard.tsx';

/** Articles by the people you follow. */
export function FriendsArticles() {
  const contacts = useContacts();
  const ready = useListsReady();
  const filter = contacts.length ? { kinds: [Kind.Article], authors: contacts, limit: 60 } : null;
  if (ready && !contacts.length)
    return (
      <Screen title="Articles">
        <EmptyState pose="search" title="Nobody here yet" action={<Button onClick={() => nav.push(links.discover)}>Find people</Button>}>
          Articles by the people you follow show up here.
        </EmptyState>
      </Screen>
    );
  return <List title="Articles" filter={filter} empty="The people you follow have not published any." />;
}

export function PersonArticles() {
  const e = parseEntity(useRoute<{ id: string }>().params.id);
  if (e?.type !== 'profile')
    return (
      <Screen title="Articles">
        <EmptyState pose="shrug" title="This link is broken" />
      </Screen>
    );
  return <By pubkey={e.pubkey} />;
}
function By({ pubkey }: { pubkey: string }) {
  const { name } = useProfile(pubkey);
  return <List title={`Articles by ${name}`} filter={{ kinds: [Kind.Article], authors: [pubkey], limit: 100 }} empty={`${name} has not published any.`} />;
}

function List({ title, filter, empty }: { title: string; filter: Filter | null; empty: string }) {
  const { events, ready } = useEvents(filter);
  const muted = useMuteVersion();
  const articles = useMemo(
    () => events.filter((e) => e.content.trim() && !client.actions.isHidden(e)).map(readArticle).sort((a, b) => b.at - a.at),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [events, muted],
  );
  return (
    <Screen title={title}>
      {articles.map((a) => (
        <ArticleCard key={a.event.id} article={a} />
      ))}
      {!articles.length && (ready ? <EmptyState pose="sleep" title="No articles">{empty}</EmptyState> : <Spinner />)}
    </Screen>
  );
}
