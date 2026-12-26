import { memo, useLayoutEffect, useRef, useState } from 'react';
import { links } from '@/app';
import { longTime } from '@/lib/time';
import { parseContent, useEvent, useProfile, type NostrEvent, type ParsedContent, type TimelineItem } from '@/nostr';
import { authorTint, Avatar, Button, Link, MediaGrid, Name, NoteActions, NoteTime, PollBox, Quotes, RichText, Sensitive, useCovered, useNavigate } from '@/ui';
import css from './deck.module.css';

/** Text sizes from the poster look down to comfortable reading. */
const SIZES = [39, 34, 29, 25, 21, 19];
/** Remembered per note and card height, so scrolling back does not measure again. */
const fitted = new Map<string, { size: number; cut: boolean }>();

/** Picks the largest text size that fits, then cuts what still does not. */
function useFit(note: NostrEvent, height: number, covered: boolean) {
  const body = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const key = `${note.id}:${height}${covered ? ':covered' : ''}`;
  const [cut, setCut] = useState(() => fitted.get(key)?.cut ?? false);
  useLayoutEffect(() => {
    let live = true;
    const apply = (fresh: boolean) => {
      const b = body.current;
      const t = text.current;
      if (!b || !t || !b.clientHeight) return;
      let f = fresh ? undefined : fitted.get(key);
      const put = (size: number, clip: boolean) => {
        t.style.setProperty('--size', `${size}px`);
        t.dataset['size'] = size <= 25 ? 'read' : 'poster';
        t.toggleAttribute('data-cut', clip);
      };
      if (!f) {
        // Links and lists of topics are drawn small, so their length does not count.
        const n = covered ? 0 : parseContent(note).tokens.reduce((sum, x) => sum + (x.type === 'text' ? x.text.length : x.type === 'break' ? 8 : 10), 0);
        // Skip sizes that cannot work, to save layouts.
        let i = n > 700 ? 4 : n > 380 ? 3 : n > 230 ? 1 : 0;
        put(SIZES[i]!, false);
        // Tight lines let descenders hang out a little; that is not overflow.
        const slack = 10;
        const fits = () => b.scrollHeight <= b.clientHeight + slack && t.scrollWidth <= t.clientWidth + 1;
        while (!fits() && i < SIZES.length - 1) put(SIZES[++i]!, false);
        f = { size: SIZES[i]!, cut: b.scrollHeight > b.clientHeight + slack };
        if (fitted.size > 400) fitted.clear();
        fitted.set(key, f);
      }
      put(f.size, f.cut);
      setCut(f.cut);
    };
    apply(false);
    // Measurements made with a fallback font are wrong.
    if (document.fonts.status !== 'loaded') void document.fonts.ready.then(() => live && apply(true));
    return () => {
      live = false;
    };
  }, [key, note, covered]);
  return { body, text, cut };
}

/** A picture takes the height its shape asks for, and more when there is nothing else on the card. It gives way to words. */
function photoHeight({ media, tokens }: ParsedContent): number {
  const { width, height } = media[0]!;
  const alone = !tokens.some((t) => t.type !== 'quote');
  if (media.length > 1) return alone ? 420 : 300;
  if (!width || !height) return alone ? 400 : 270;
  return Math.round(Math.min(alone ? 560 : 460, Math.max(200, (342 * height) / width)));
}

/** One note, filling the screen. The parent moves `data-part` elements while scrolling. */
export const DeckCard = memo(function DeckCard({ item, height, index, current, shaded }: { item: TimelineItem; height: number; index: number; current: boolean; shaded: boolean }) {
  const note = useEvent(item.id) ?? item.event;
  return (
    <div className={css['slot']} data-slot={index} data-id={item.id} style={{ height, top: index * height }}>
      <div className={css['lift']} data-nudge="">
        {note ? <Filled note={note} height={height} current={current} shaded={shaded} {...(item.repost ? { by: item.repost.pubkey } : {})} /> : <div className={`${css['card']} ${css['blank']}`} data-part="card" />}
      </div>
    </div>
  );
});

function Filled({ note, by, height, current, shaded }: { note: NostrEvent; by?: string; height: number; current: boolean; shaded: boolean }) {
  const go = useNavigate();
  const { name } = useProfile(note.pubkey);
  const content = parseContent(note);
  const covered = useCovered(note.id, content);
  const { body, text, cut } = useFit(note, height, covered);
  const tint = authorTint(note.pubkey, shaded);
  return (
    <article className={css['card']} data-part="card" data-note={note.id} data-press="" aria-current={current || undefined} {...tint}>
      <div className={css['glow']} data-part="glow" />
      <div className={css['who']} data-part="who">
        <Link to={links.profile(note.pubkey)} stop aria-label={name}>
          <span data-part="avatar" style={{ display: 'block' }}>
            <Avatar pubkey={note.pubkey} />
          </span>
        </Link>
        <span className={css['names']} data-part="names">
          <Link to={links.profile(note.pubkey)} stop className={css['name']} data-part="name">
            {name}
          </Link>
          <span className={css['when']} data-part="when">
            <Link to={links.note(note)} stop aria-label={longTime(note.created_at)}>
              <NoteTime note={note} />
            </Link>
            {by && (
              <>
                {', reposted by '}
                <Name pubkey={by} />
              </>
            )}
          </span>
        </span>
      </div>
      <div ref={body} className={css['body']}>
        <div ref={text} className={css['big']} data-part="text">
          <Sensitive id={note.id} content={content}>
            <RichText content={content} inherit chips />
          </Sensitive>
        </div>
        {cut && (
          <Button look="plain" className={css['rest']} onClick={() => go(links.note(note))}>
            Read the rest
          </Button>
        )}
        <div className={css['extras']} data-part="media">
          {!covered && <PollBox note={note} />}
          {!covered && <Quotes content={content} />}
          {!covered && content.media.length > 0 && (
            <div className={css['photo']} style={{ '--photo': `${photoHeight(content)}px` } as React.CSSProperties}>
              <MediaGrid media={content.media} fill />
            </div>
          )}
        </div>
      </div>
      <div className={css['tools']} data-part="tools">
        <NoteActions note={note} size={23} more onReply={() => go(`${links.note(note)}?reply=1`)} />
      </div>
    </article>
  );
}
