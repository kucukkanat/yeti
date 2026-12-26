import { useEffect, useMemo, useState } from 'react';
import { links, nav, useRoute } from '@/app';
import { shareUrl } from '@/lib/base';
import { longTime } from '@/lib/time';
import { client, Kind, parseEntity, useEvents, useIsListed, useIsMuted, useNoteStats, useProfile } from '@/nostr';
import { Avatar, askToJoin, Button, Count, EmptyState, haptic, Icon, IconButton, like, Link, NoteMenu, Pressable, save, Screen, Spinner, toast, toastError } from '@/ui';
import { readArticle, type Article } from './article.ts';
import css from './library.module.css';
import { Markdown } from './Markdown.tsx';

export default function ArticleScreen() {
  const e = parseEntity(useRoute<{ id: string }>().params.id);
  if (e?.type !== 'address' || e.kind !== Kind.Article)
    return (
      <Screen title="Article">
        <EmptyState pose="shrug" title="This link is broken" />
      </Screen>
    );
  return <Find pubkey={e.pubkey} identifier={e.identifier} relays={e.relays} />;
}

function Find({ pubkey, identifier, relays }: { pubkey: string; identifier: string; relays: string[] }) {
  // Asks even when there is a copy: articles get corrected.
  const { events, ready } = useEvents({ kinds: [Kind.Article], authors: [pubkey], '#d': [identifier] }, relays);
  const muted = useIsMuted(pubkey);
  const [look, setLook] = useState(false);
  useEffect(() => client.needPerson(pubkey), [pubkey]);
  const event = events[0];
  if (event && (!muted || look)) return <Read article={readArticle(event)} />;
  return (
    <Screen title="Article">
      {event ? (
        <EmptyState pose="sleep" title="You muted this person" action={<Button look="soft" onClick={() => setLook(true)}>Read it anyway</Button>} />
      ) : ready ? (
        <EmptyState pose="search" title="Article not found">
          It may have been deleted, or its server is not answering.
        </EmptyState>
      ) : (
        <Spinner />
      )}
    </Screen>
  );
}

function Read({ article }: { article: Article }) {
  const { event, title, summary, image, at, minutes, identifier } = article;
  const { name } = useProfile(event.pubkey);
  const stats = useNoteStats(event.id);
  const saved = useIsListed('save', event);
  const body = useMemo(() => <Markdown source={event.content} />, [event.content]);
  const share = async () => {
    const url = shareUrl(links.article({ pubkey: event.pubkey, identifier }, client.router.writeRelays(event.pubkey) ?? []));
    try {
      if (typeof navigator.share === 'function' && matchMedia('(pointer: coarse)').matches) return await navigator.share({ title, url });
      await navigator.clipboard.writeText(url);
      toast('Link copied');
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toastError(e, 'The link could not be copied.');
    }
  };
  const repost = () => {
    if (!client.session.account) return askToJoin();
    haptic();
    client.actions.setReposted(event, !stats.reposted).then(() => toast(stats.reposted ? 'Repost removed' : 'Reposted'), toastError);
  };
  return (
    <Screen title={title} titleNode="" action={<IconButton icon="more" label="More" onClick={() => nav.present(<NoteMenu note={event} />, 'Article options')} />}>
      <article className={css['article']}>
        {image && <img className={css['cover']} src={image} alt="" decoding="async" draggable={false} />}
        <h1 dir="auto">{title}</h1>
        {summary && <p className={css['lead']} dir="auto">{summary}</p>}
        <Link to={links.profile(event.pubkey)} className={css['by']}>
          <Avatar pubkey={event.pubkey} size={40} />
          <span>
            <b>{name}</b>
            <span className={css['meta']}>
              {longTime(at)}, {minutes} min
            </span>
          </span>
        </Link>
        <div className={css['prose']}>{body}</div>
        <div className={css['tools']}>
          <Pressable aria-label={`Like, ${stats.likes}`} aria-pressed={stats.liked} onClick={(e) => like(event, !stats.liked, undefined, e.currentTarget.firstElementChild)}>
            <span>
              <Icon name="like" filled={stats.liked} />
            </span>
            <Count value={stats.likes} />
          </Pressable>
          <Pressable aria-label={`Repost, ${stats.reposts}`} aria-pressed={stats.reposted} onClick={repost}>
            <Icon name="repost" />
            <Count value={stats.reposts} />
          </Pressable>
          <Pressable aria-label={saved ? 'Remove from saved' : 'Save'} aria-pressed={saved} onClick={() => (client.session.account ? save(event, !saved) : askToJoin())}>
            <Icon name="bookmark" filled={saved} />
          </Pressable>
          <Pressable aria-label="Share" onClick={() => void share()}>
            <Icon name="share" />
          </Pressable>
        </div>
      </article>
    </Screen>
  );
}
