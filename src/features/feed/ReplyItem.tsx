import { memo } from 'react';
import { links } from '@/app';
import { longTime } from '@/lib/time';
import { parseContent, useIsHidden, useIsMuted, useNoteStats, useProfile, type NostrEvent } from '@/nostr';
import { authorTint, Avatar, Count, FoldedText, Icon, like, Link, MediaGrid, Mine, MoreButton, NoteTime, Pressable, Quotes, Sensitive, useFeedMode } from '@/ui';
import css from './thread.module.css';

interface Props {
  note: NostrEvent;
  depth?: number;
  /** The reply being written answers this one. */
  chosen?: boolean;
  onReply(note: NostrEvent, from: HTMLElement): void;
}
/** Deeper levels would leave no room for words. */
const DEEPEST = 4;

/** One note in a conversation: a bubble in the author's colour, or a row in the list look. */
export const ReplyItem = memo(function ReplyItem({ note, depth = 0, chosen = false, onReply }: Props) {
  const mode = useFeedMode();
  const { name } = useProfile(note.pubkey);
  const s = useNoteStats(note.id);
  const content = parseContent(note);
  const hidden = useIsHidden(note);
  const muted = useIsMuted(note.pubkey);
  // Replies like this are left out. One higher up in the conversation keeps its place, or the rest makes no sense.
  if (hidden) return <p className={css['none']}>{muted ? 'A note from someone you muted' : 'A note about something you muted'}</p>;
  const deck = mode === 'deck';
  const indent = Math.min(depth, DEEPEST) * (deck ? 26 : 22);
  const body = (
    <>
      <span className={css['by']}>
        <Link to={links.profile(note.pubkey)} stop className={css['name']} data-part="name">
          {name}
        </Link>
        <Link to={links.note(note)} stop className={css['time']} aria-label={longTime(note.created_at)}>
          <NoteTime note={note} />
        </Link>
      </span>
      <Sensitive id={note.id} content={content}>
        <FoldedText content={content} />
        <Quotes content={content} />
        {content.media.length > 0 && (
          <div className={css['media']}>
            <MediaGrid media={content.media} />
          </div>
        )}
      </Sensitive>
    </>
  );
  return (
    <article className={css['reply']} data-note={note.id} data-nudge="" data-chosen={chosen ? '' : undefined} data-depth={depth} {...authorTint(note.pubkey)}>
      <div className={css['replyIn']} style={{ marginLeft: indent }}>
        <Link to={links.profile(note.pubkey)} stop aria-label={name} className={css['face']} data-part="avatar">
          <Avatar pubkey={note.pubkey} size={deck ? 38 : 40} />
        </Link>
        <div className={css['replyMain']}>
          <div className={css['bubble']} data-part="bubble">
            {body}
          </div>
          <div className={css['under']}>
            <Pressable
              className={`${css['small']} ${s.liked ? css['liked'] : ''}`}
              aria-label={`Like, ${s.likes}`}
              aria-pressed={s.liked}
              onClick={(e) => like(note, !s.liked, undefined, e.currentTarget.firstElementChild)}
            >
              <span style={{ display: 'block' }}>
                {s.mine ? <Mine reaction={s.mine} size={18} /> : <Icon name="like" size={18} filled={s.liked} />}
              </span>
              <Count value={s.likes} />
            </Pressable>
            <Pressable className={css['small']} onClick={(e) => onReply(note, e.currentTarget)}>
              Reply
            </Pressable>
            <MoreButton note={note} size={18} className={css['small']} />
          </div>
        </div>
      </div>
    </article>
  );
});
