import { useRef, type RefObject } from 'react';
import { links } from '../../lib/links.ts';
import { client } from '../../nostr/instance.ts';
import { useNoteStats } from '../../nostr/hooks.ts';
import type { Reaction } from '../../nostr/reactions.ts';
import type { NostrEvent } from '../../nostr/types.ts';
import { authorColor } from '../colors.ts';
import { Pressable } from '../controls.tsx';
import { Icon } from '../Icon.tsx';
import { burst, calm, Count, haptic, move } from '../motion/index.ts';
import { Emoji } from '../RichText.tsx';
import { useNavigate, usePresent } from '../screen-context.ts';
import { askToJoin, toast, toastError } from '../Toast.tsx';
import { NoteMenu } from './NoteMenu.tsx';
import css from './note.module.css';

/** Hearts in the author's colour, from a point on the screen. */
export function celebrate(x: number, y: number, pubkey: string) {
  const c = authorColor(pubkey);
  burst(x, y, [c.body, '#FFFFFF', c.body, c.light]);
  haptic('success');
}
const centre = (el: Element): [number, number] => {
  const r = el.getBoundingClientRect();
  return [r.left + r.width / 2, r.top + r.height / 2];
};

/** Like with everything that goes with it. Shared by the button, a double tap and the action fan. */
export function like(note: NostrEvent, on: boolean, at?: [number, number], icon?: Element | null) {
  if (!client.session.account) return askToJoin();
  if (icon && !calm()) void move(icon as HTMLElement).set({ scaleY: on ? 0.55 : 0.8, scaleX: on ? 1.25 : 0.9 }).to({ scaleX: 1, scaleY: 1 }, { spring: 'bouncy', velocity: on ? { scaleX: 9, scaleY: 12 } : {} });
  const from = at ?? (icon ? centre(icon) : undefined);
  if (on && from) celebrate(from[0], from[1], note.pubkey);
  else haptic();
  client.actions.setLiked(note, on).catch(toastError);
}
/** Repost: the arrows spin once and the note nudges sideways. */
export function repost(note: NostrEvent, on: boolean, quote: () => void, icon?: Element | null) {
  if (!client.session.account) return askToJoin();
  if (!calm()) {
    if (icon) void move(icon as HTMLElement).set({ rotate: on ? -360 : 360 }).to({ rotate: 0 }, { spring: 'gentle' });
    const card = icon?.closest<HTMLElement>('[data-nudge]') ?? document.querySelector<HTMLElement>(`[data-note="${note.id}"]`)?.closest<HTMLElement>('[data-nudge]');
    if (card && on) void move(card).kick({ x: 420 });
  }
  haptic();
  client.actions.setReposted(note, on).catch(toastError);
  if (on) toast('Reposted', { action: { label: 'Add a comment', run: quote }, ms: 3500 });
  else toast('Repost removed');
}

/** Reply, repost and like, with counts. `onReply` overrides opening the conversation. `more` adds the menu. */
export function NoteActions({ note, onReply, size = 22, more = false }: { note: NostrEvent; onReply?: (button: HTMLElement) => void; size?: number; more?: boolean }) {
  const s = useNoteStats(note.id);
  const go = useNavigate();
  const heart = useRef<HTMLSpanElement>(null);
  const arrows = useRef<HTMLSpanElement>(null);
  return (
    <div className={css['actions']} onClick={(e) => e.stopPropagation()}>
      <Pressable className={css['action']} aria-label={`Reply, ${s.replies}`} onClick={(e) => (!client.session.account ? askToJoin() : onReply ? onReply(e.currentTarget) : go(links.compose({ reply: note })))}>
        <Icon name="reply" size={size} />
        <Count value={s.replies} />
      </Pressable>
      <Pressable
        className={`${css['action']} ${s.reposted ? css['reposted'] : ''}`}
        aria-label={`Repost, ${s.reposts}`}
        aria-pressed={s.reposted}
        onClick={() => repost(note, !s.reposted, () => go(links.compose({ quote: note })), arrows.current)}
      >
        <Effect ref={arrows}>
          <Icon name="repost" size={size} />
        </Effect>
        <Count value={s.reposts} />
      </Pressable>
      <Pressable className={`${css['action']} ${s.liked ? css['liked'] : ''}`} aria-label={`Like, ${s.likes}`} aria-pressed={s.liked} onClick={() => like(note, !s.liked, undefined, heart.current)}>
        <Effect ref={heart}>
          {s.mine ? <Mine reaction={s.mine} size={size} /> : <Icon name="like" size={size} filled={s.liked} />}
        </Effect>
        <Count value={s.likes} />
      </Pressable>
      {more && <MoreButton note={note} size={size} />}
    </div>
  );
}
/** The emoji someone chose, in the space of the heart. */
export const Mine = ({ reaction, size }: { reaction: Reaction; size: number }) => (
  <span style={{ display: 'grid', placeItems: 'center', width: size, height: size, fontSize: size * 0.85, lineHeight: 1 }}>{reaction.url ? <Emoji name={reaction.text} url={reaction.url} /> : reaction.text}</span>
);
const Effect = ({ ref, children }: { ref: RefObject<HTMLSpanElement | null>; children: React.ReactNode }) => (
  <span ref={ref} style={{ display: 'block' }}>
    {children}
  </span>
);

/** Quote, share, mute, delete. */
export function MoreButton({ note, size = 22, className = css['action'] }: { note: NostrEvent; size?: number; className?: string | undefined }) {
  const present = usePresent();
  return (
    <Pressable
      className={`${className ?? ''} ${css['more']}`}
      aria-label="More"
      onClick={(e) => {
        e.stopPropagation();
        present(<NoteMenu note={note} />, 'Note options');
      }}
    >
      <Icon name="more" size={size} />
    </Pressable>
  );
}
