import { memo, useState } from 'react';
import { links } from '../../lib/links.ts';
import { longTime, shortTime } from '../../lib/time.ts';
import { parseContent, type ParsedContent } from '../../nostr/content.ts';
import { useDelivery, useProfile } from '../../nostr/hooks.ts';
import type { NostrEvent } from '../../nostr/types.ts';
import { Avatar } from '../Avatar.tsx';
import { authorTint } from '../colors.ts';
import { Link, Pressable } from '../controls.tsx';
import { MediaGrid } from '../Media.tsx';
import { Name, RichText } from '../RichText.tsx';
import { useNavigate } from '../screen-context.ts';
import { MoreButton, NoteActions } from './NoteActions.tsx';
import { PollBox } from './Poll.tsx';
import { Quotes } from './Quote.tsx';
import { Sensitive } from './Sensitive.tsx';
import css from './note.module.css';

/** Age of a note, or what is happening to it while it is on its way out. */
export function NoteTime({ note }: { note: NostrEvent }) {
  const delivery = useDelivery(note.id);
  if (delivery === 'sending') return <>Sending</>;
  if (delivery === 'failed') return <>Not sent</>;
  return <>{shortTime(note.created_at)}</>;
}

const openings = new WeakMap<ParsedContent, ParsedContent>();
/** Enough of a very long note to fill the folded lines, so that rows of essays stay cheap. */
function opening(content: ParsedContent): ParsedContent {
  if (content.text.length < 1500 && content.tokens.length < 80) return content;
  let short = openings.get(content);
  if (!short) {
    let n = 0;
    const tokens: ParsedContent['tokens'] = [];
    for (const t of content.tokens) {
      if (n > 1200 || tokens.length > 60) break;
      tokens.push(t.type === 'text' ? { ...t, text: t.text.slice(0, 1200) } : t);
      n += t.type === 'text' ? t.text.length : 20;
    }
    openings.set(content, (short = { ...content, tokens, topics: [] }));
  }
  return short;
}

/** What was unfolded stays that way when its row was away for a while. */
const unfolded = new WeakSet<ParsedContent>();

/** Text of a note, folded when it is very long. */
export function FoldedText({ content }: { content: ParsedContent }) {
  const [open, setOpen] = useState(() => unfolded.has(content));
  const long = content.text.length > 420 || content.tokens.filter((t) => t.type === 'break').length > 9;
  return (
    <>
      <span className={`${css['text']} ${long && !open ? css['folded'] : ''}`}>
        <RichText content={long && !open ? opening(content) : content} />
      </span>
      {long && (
        <Pressable
          className={css['unfold']}
          aria-expanded={open}
          onClick={(e) => {
            e.stopPropagation();
            if (open) unfolded.delete(content);
            else unfolded.add(content);
            setOpen(!open);
          }}
        >
          {open ? 'Show less' : 'Show more'}
        </Pressable>
      )}
    </>
  );
}

/** A note as a list row, for profiles, topics, search and the perched feed. Tap anywhere to open it. */
export const NoteRow = memo(function NoteRow({ note, repostedBy, actions = true }: { note: NostrEvent; repostedBy?: string; actions?: boolean }) {
  const go = useNavigate();
  const profile = useProfile(note.pubkey);
  const content = parseContent(note);
  const open = () => {
    // Selecting text is not a tap.
    if (!getSelection()?.toString()) go(links.note(note));
  };
  return (
    <article className={css['row']} data-note={note.id} data-nudge="" {...authorTint(note.pubkey)} onClick={open}>
      <Link to={links.profile(note.pubkey)} stop aria-label={profile.name} data-part="avatar" style={{ alignSelf: 'flex-start' }}>
        <Avatar pubkey={note.pubkey} />
      </Link>
      <div className={css['main']}>
        {repostedBy && (
          <span className={css['by']}>
            <Name pubkey={repostedBy} /> reposted
          </span>
        )}
        <span className={css['head']}>
          <Link to={links.profile(note.pubkey)} stop className={css['name']} data-part="name">
            {profile.name}
          </Link>
          <Link to={links.note(note)} stop className={css['time']} data-part="when" aria-label={longTime(note.created_at)}>
            <NoteTime note={note} />
          </Link>
          {actions && <MoreButton note={note} size={20} className={css['corner']} />}
        </span>
        <Sensitive id={note.id} content={content}>
          <div data-part="text">
            <FoldedText content={content} />
          </div>
          <PollBox note={note} />
          <Quotes content={content} />
          {content.media.length > 0 && (
            <div className={css['media']}>
              <MediaGrid media={content.media} />
            </div>
          )}
        </Sensitive>
        {actions && <NoteActions note={note} size={21} onReply={() => go(`${links.note(note)}?reply=1`)} />}
      </div>
    </article>
  );
});
