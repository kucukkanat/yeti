import { useMemo, useState } from 'react';
import { client, isHex64, Kind, useAddress, useEvent, useMe, useOwnKnown, useReplaceable } from '@/nostr';
import { Button, EmptyState, Footnote, NoteRow, Screen, Spinner, toastError } from '@/ui';
import { readArticle } from './article.ts';
import { ArticleCard } from './ArticleCard.tsx';
import css from './library.module.css';

const PART = 30;

/** Notes and articles kept for later (NIP-51, kind 10003). */
export default function SavedScreen() {
  const list = useReplaceable(Kind.Bookmarks, useMe());
  const known = useOwnKnown(Kind.Bookmarks);
  const [limit, setLimit] = useState(PART);
  const tags = useMemo(() => (list?.tags ?? []).filter((t) => (t[0] === 'e' && isHex64(t[1])) || (t[0] === 'a' && t[1]?.startsWith(`${Kind.Article}:`))).reverse(), [list]);
  return (
    <Screen title="Saved">
      {tags.slice(0, limit).map((t) => (t[0] === 'e' ? <SavedNote key={t[1]} tag={t} /> : <SavedArticle key={t[1]} tag={t} />))}
      {tags.length > limit && (
        <div className={css['centre']}>
          <Button look="soft" onClick={() => setLimit((n) => n + PART)}>
            Show more
          </Button>
        </div>
      )}
      {!tags.length &&
        (known ? (
          <EmptyState pose="sleep" title="Nothing saved yet">
            Choose Save in the menu of a note or below an article.
          </EmptyState>
        ) : (
          <Spinner />
        ))}
      {(tags.length > 0 || known) && <Footnote>What you save is public: others can look it up.{list?.content ? ' You also have private entries from another app, which are not shown here.' : ''}</Footnote>}
    </Screen>
  );
}

const Gone = ({ tag }: { tag: string[] }) => (
  <div className={css['gone']}>
    <span>Not available right now</span>
    <Button look="plain" onClick={() => void client.actions.forget('save', tag).catch(toastError)}>
      Remove
    </Button>
  </div>
);
function SavedNote({ tag }: { tag: string[] }) {
  const note = useEvent(tag[1], tag[2] ? [tag[2]] : undefined, isHex64(tag[3]) ? tag[3] : undefined);
  return note ? <NoteRow note={note} /> : <Gone tag={tag} />;
}
function SavedArticle({ tag }: { tag: string[] }) {
  const [, pubkey = '', ...d] = tag[1]!.split(':');
  return isHex64(pubkey) ? <Article tag={tag} pubkey={pubkey} identifier={d.join(':')} /> : <Gone tag={tag} />;
}
function Article({ tag, pubkey, identifier }: { tag: string[]; pubkey: string; identifier: string }) {
  const event = useAddress({ kind: Kind.Article, pubkey, identifier, ...(tag[2] ? { relays: [tag[2]] } : {}) });
  return event ? <ArticleCard article={readArticle(event)} /> : <Gone tag={tag} />;
}
