import { useMemo } from 'react';
import { useRoute } from '@/app';
import { client, isHex64, Kind, parseEntity, reactionTarget, readReaction, tagValue, useEvents, useMuteVersion, type NostrEvent, type Reaction } from '@/nostr';
import { EmptyState, Footnote, Group, Heading, Icon, Mine, PersonRow, Screen, Spinner } from '@/ui';

/** Who liked and reposted a note. */
export default function ReactionsScreen() {
  const { id } = useRoute<{ id: string }>().params;
  const e = isHex64(id) ? { type: 'event' as const, id, author: undefined } : parseEntity(id);
  if (e?.type !== 'event')
    return (
      <Screen title="Likes and reposts">
        <EmptyState pose="shrug" title="This link is broken" />
      </Screen>
    );
  return <People id={e.id} author={e.author} />;
}

/** One entry per person: the latest thing they reacted with. */
export function gather(events: NostrEvent[], id: string, hidden: (pubkey: string) => boolean) {
  const likes = new Map<string, Reaction | null>();
  const reposts = new Set<string>();
  for (const e of [...events].sort((a, b) => b.created_at - a.created_at)) {
    if (hidden(e.pubkey)) continue;
    if (e.kind === Kind.Reaction) {
      if (reactionTarget(e) === id && e.content !== '-' && !likes.has(e.pubkey)) likes.set(e.pubkey, readReaction(e));
    } else if (tagValue(e, 'e') === id) reposts.add(e.pubkey);
  }
  return { likes: [...likes], reposts: [...reposts] };
}

function People({ id, author }: { id: string; author: string | undefined }) {
  const { events, ready } = useEvents({ kinds: [Kind.Reaction, Kind.Repost, Kind.GenericRepost], '#e': [id], limit: 500 }, (author && client.router.inbox(author)?.slice(0, 2)) || undefined);
  const muted = useMuteVersion();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const { likes, reposts } = useMemo(() => gather(events, id, client.actions.isMuted), [events, id, muted]);
  return (
    <Screen title="Likes and reposts">
      {!likes.length && !reposts.length && (ready ? <EmptyState pose="sleep" title="Nobody yet">Likes and reposts of this note show up here.</EmptyState> : <Spinner />)}
      {likes.length > 0 && (
        <>
          <Heading>Reactions</Heading>
          <Group>
            {likes.map(([p, what]) => (
              <PersonRow key={p} pubkey={p} end={<span data-reaction="">{what ? <Mine reaction={what} size={26} /> : <Icon name="like" size={22} filled />}</span>} />
            ))}
          </Group>
        </>
      )}
      {reposts.length > 0 && (
        <>
          <Heading>Reposts</Heading>
          <Group>
            {reposts.map((p) => (
              <PersonRow key={p} pubkey={p} />
            ))}
          </Group>
        </>
      )}
      {(likes.length > 0 || reposts.length > 0) && <Footnote>There may be more on servers you are not connected to.</Footnote>}
    </Screen>
  );
}
