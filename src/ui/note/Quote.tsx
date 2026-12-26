import { useEffect, useState } from 'react';
import { links } from '../../lib/links.ts';
import type { ParsedContent } from '../../nostr/content.ts';
import { parseContent } from '../../nostr/content.ts';
import { naddr, nevent } from '../../nostr/entities.ts';
import { useAddress, useEvent, useIsHidden, useIsMuted, useProfile } from '../../nostr/hooks.ts';
import { describeEvent, kindName, readsLikeNote } from '../../nostr/kinds.ts';
import type { NostrEvent } from '../../nostr/types.ts';
import { isAddressable, Kind, tagValue } from '../../nostr/types.ts';
import { Avatar } from '../Avatar.tsx';
import { authorTint } from '../colors.ts';
import { Link } from '../controls.tsx';
import { RichText } from '../RichText.tsx';
import { NoteTime } from './NoteRow.tsx';
import css from './note.module.css';

type Ref = Extract<ParsedContent['tokens'][number], { type: 'quote' }>['entity'];
const keyOf = (e: Ref) => (e.type === 'event' ? e.id : `${e.kind}:${e.pubkey}:${e.identifier}`);

/** What this note quotes, at most two, each on its author's colour. */
export function Quotes({ content }: { content: ParsedContent }) {
  const list = new Map(content.tokens.flatMap((t) => (t.type === 'quote' ? [[keyOf(t.entity), t.entity] as const] : [])));
  return [...list].slice(0, 2).map(([key, e]) => (e.type === 'event' ? <Quote key={key} id={e.id} hints={e.relays} {...(e.author ? { author: e.author } : {})} /> : <AddressQuote key={key} at={e} />));
}

/** Loading takes a moment, but not for ever. */
function useLate(waiting: boolean) {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const t = setTimeout(() => setLate(true), 8000);
    return () => clearTimeout(t);
  }, [waiting]);
  return late;
}

/** A quoted note inside another one. Keeps the same height from loading to loaded for a short note. */
export function Quote({ id, hints, author }: { id: string; hints?: string[]; author?: string }) {
  const note = useEvent(id, hints, author);
  const late = useLate(!note);
  if (!note) return <span className={`${css['quote']} ${css['quoteWait']}`}>{late ? 'This note is not available' : 'Loading a quoted note'}</span>;
  return readsLikeNote(note.kind) ? <QuoteCard note={note} /> : <OtherCard event={note} />;
}

function AddressQuote({ at }: { at: Extract<Ref, { type: 'address' }> }) {
  const event = useAddress(at);
  const late = useLate(!event);
  if (!event) return <span className={`${css['quote']} ${css['quoteWait']}`}>{late ? `${kindName(at.kind)}, not available right now` : `${kindName(at.kind)}, loading`}</span>;
  return <OtherCard event={event} />;
}

/** Something that is not a note: what it is, its title, and a way to open it, on the web when this app has no screen for it. */
function OtherCard({ event, link = true }: { event: NostrEvent; link?: boolean }) {
  const { name } = useProfile(event.pubkey);
  const muted = useIsMuted(event.pubkey);
  if (muted) return <span className={`${css['quote']} ${css['quoteWait']}`}>Something from someone you muted</span>;
  const d = describeEvent(event);
  const identifier = tagValue(event, 'd');
  const body = (
    <>
      <span className={css['quoteText']}>
        <span className={css['quoteHead']}>
          <Avatar pubkey={event.pubkey} size={22} />
          <span className={css['name']}>{name}</span>
        </span>
        <span className={css['quoteBody']}>
          <span className={css['kind']}>{d.what}</span>
          {d.title && <b>{d.title}</b>}
          {d.title && d.text ? <br /> : null}
          {d.text}
        </span>
      </span>
      {d.image && <img className={css['thumb']} src={d.image} alt="" loading="lazy" decoding="async" draggable={false} />}
    </>
  );
  if (!link)
    return (
      <span className={css['quote']} {...authorTint(event.pubkey)}>
        {body}
      </span>
    );
  if (event.kind === Kind.FollowPack)
    return (
      <Link to={links.pack(event.pubkey, identifier ?? '')} stop className={css['quote']} {...authorTint(event.pubkey)}>
        {body}
      </Link>
    );
  if (event.kind === Kind.Article)
    return (
      <Link to={links.article({ pubkey: event.pubkey, identifier: identifier ?? '' })} stop className={css['quote']} {...authorTint(event.pubkey)}>
        {body}
      </Link>
    );
  const id = isAddressable(event.kind) ? naddr(event.kind, event.pubkey, identifier ?? '') : nevent(event.id, [], event.pubkey);
  return (
    <a href={`https://njump.me/${id}`} target="_blank" rel="noopener noreferrer nofollow" className={css['quote']} onClick={(e) => e.stopPropagation()} {...authorTint(event.pubkey)}>
      {body}
    </a>
  );
}

export const QuoteCard = (p: { note: NostrEvent; link?: boolean }) => (readsLikeNote(p.note.kind) ? <WordsCard {...p} /> : <OtherCard event={p.note} {...(p.link === undefined ? {} : { link: p.link })} />);
function WordsCard({ note, link = true }: { note: NostrEvent; link?: boolean }) {
  const { name } = useProfile(note.pubkey);
  const muted = useIsMuted(note.pubkey);
  const hidden = useIsHidden(note);
  if (hidden) return <span className={`${css['quote']} ${css['quoteWait']}`}>{muted ? 'A note from someone you muted' : 'A note about something you muted'}</span>;
  const content = parseContent(note);
  const covered = content.warning !== undefined;
  const picture = covered ? undefined : content.media.find((m) => m.kind === 'image');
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
        {note.kind === Kind.Poll && <span className={css['kind']}>Poll</span>}
        <span className={css['quoteBody']}>{covered ? `Marked as sensitive${content.warning ? `: ${content.warning}` : ''}` : content.tokens.length + content.topics.length ? <RichText content={content} interactive={false} /> : content.media.length ? (content.media[0]!.alt ?? (content.media[0]!.kind === 'video' ? 'Video' : 'Picture')) : 'Empty note'}</span>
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
