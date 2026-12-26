import { useEffect, useState } from 'react';
import { links } from '../../lib/links.ts';
import type { ParsedContent } from '../../nostr/content.ts';
import { parseContent } from '../../nostr/content.ts';
import { useEvent, useIsMuted, useProfile } from '../../nostr/hooks.ts';
import type { NostrEvent } from '../../nostr/types.ts';
import { Avatar } from '../Avatar.tsx';
import { authorTint } from '../colors.ts';
import { Link } from '../controls.tsx';
import { RichText } from '../RichText.tsx';
import { NoteTime } from './NoteRow.tsx';
import css from './note.module.css';

/** The notes quoted in this one, at most two, each on its author's colour. */
export function Quotes({ content }: { content: ParsedContent }) {
  const seen = new Set<string>();
  const list = content.tokens.flatMap((t) => {
    if (t.type !== 'quote' || t.entity.type !== 'event' || seen.has(t.entity.id)) return [];
    seen.add(t.entity.id);
    return [t.entity];
  });
  return list.slice(0, 2).map((e) => <Quote key={e.id} id={e.id} hints={e.relays} {...(e.author ? { author: e.author } : {})} />);
}

/** A quoted note inside another one. Keeps the same height from loading to loaded for a short note. */
export function Quote({ id, hints, author }: { id: string; hints?: string[]; author?: string }) {
  const note = useEvent(id, hints, author);
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (note) return;
    const t = setTimeout(() => setLate(true), 8000);
    return () => clearTimeout(t);
  }, [note]);
  if (!note) return <span className={`${css['quote']} ${css['quoteWait']}`}>{late ? 'This note is not available' : 'Loading a quoted note'}</span>;
  return <QuoteCard note={note} />;
}

export function QuoteCard({ note, link = true }: { note: NostrEvent; link?: boolean }) {
  const { name } = useProfile(note.pubkey);
  const muted = useIsMuted(note.pubkey);
  if (muted) return <span className={`${css['quote']} ${css['quoteWait']}`}>A note from someone you muted</span>;
  const content = parseContent(note);
  const picture = content.media.find((m) => m.kind === 'image');
  const body = (
    <>
      <span className={css['quoteText']}>
        <span className={css['quoteHead']}>
          <Avatar pubkey={note.pubkey} size={22} />
          <span className={css['name']}>{name}</span>
          <span className={css['time']}>
            <NoteTime note={note} />
          </span>
        </span>
        <span className={css['quoteBody']}>{content.tokens.length ? <RichText content={content} interactive={false} /> : content.media.length ? (content.media[0]!.alt ?? 'Picture') : 'Empty note'}</span>
      </span>
      {picture && <img className={css['thumb']} src={picture.url} alt="" loading="lazy" decoding="async" draggable={false} />}
    </>
  );
  if (!link)
    return (
      <span className={css['quote']} {...authorTint(note.pubkey)}>
        {body}
      </span>
    );
  return (
    <Link to={links.note(note)} stop className={css['quote']} {...authorTint(note.pubkey)}>
      {body}
    </Link>
  );
}
