import { memo, useLayoutEffect, useRef } from 'react';
import { links, pathForEntity } from '@/app';
import { longTime } from '@/lib/time';
import { naddr, parseContent, type Token } from '@/nostr';
import { Icon, Link, MediaGrid, move, Name, Pressable, RichText } from '@/ui';
import css from './messages.module.css';
import { FileBody } from './FileBody';
import { FILE, missedBy, type Message } from './model';
import { Names } from './parts';
import { isBigEmoji } from './text';

const HOLD_MS = 420;

function quotePath(t: Extract<Token, { type: 'quote' }>): string | null {
  const { entity: e } = t;
  return e.type === 'event' ? links.note({ id: e.id, ...(e.author ? { pubkey: e.author } : {}) }, e.relays) : pathForEntity(naddr(e.kind, e.pubkey, e.identifier, e.relays));
}

function Body({ m, trusted }: { m: Message; trusted: boolean }) {
  if (m.kind === FILE) return <FileBody m={m} trusted={trusted} />;
  const c = parseContent(m);
  const quotes = c.tokens.filter((t) => t.type === 'quote');
  return (
    <>
      <RichText content={c} inherit interactive={trusted} />
      {quotes.map((t, i) => {
        const to = trusted ? quotePath(t) : null;
        return to ? <Link key={i} to={to} className={css['shared']}>Open what was shared</Link> : <span key={i} className={css['shared']}>Shared a note</span>;
      })}
      {/* Loading a stranger's picture would tell them the message was opened. */}
      {c.media.length > 0 && (trusted ? <span className={css['media']}><MediaGrid media={c.media} /></span> : <span className={css['shared']}>{c.media.length === 1 ? 'Sent a picture' : `Sent ${c.media.length} pictures`}. Accept to see it.</span>)}
    </>
  );
}

interface Props {
  m: Message;
  mine: boolean;
  /** Shown above the first of a run in a group. */
  author: boolean;
  /** Follows a message from the same person. */
  joined: boolean;
  /** Arrived while the screen was open. */
  fresh: boolean;
  trusted: boolean;
  /** Say "Sent" under it. Only for the latest own message. */
  receipt: boolean;
  onHold(m: Message): void;
  onRetry(m: Message): void;
}
export const Bubble = memo(function Bubble({ m, mine, author, joined, fresh, trusted, receipt, onHold, onRetry }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLLIElement>(null);
  useLayoutEffect(() => {
    if (!fresh) return;
    const b = el.current!;
    // Own bubbles leap out of the composer; the one above gets out of the way.
    void move(b).set(mine ? { y: 46, scale: 0.6, opacity: 0 } : { x: -14, y: 18, scale: 0.7, opacity: 0 }).to({ x: 0, y: 0, scale: 1, opacity: 1 }, { spring: 'bouncy' });
    const above = line.current?.previousElementSibling?.querySelector<HTMLElement>('[data-bubble]');
    if (above && joined) void move(above).kick({ y: -110, x: mine ? -50 : 50 });
    // Only on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const start = useRef([0, 0]);
  const cancel = () => clearTimeout(timer.current);
  const hold = () => {
    cancel();
    onHold(m);
  };
  const big = m.kind !== FILE && isBigEmoji(m.content);
  const failed = m.state === 'failed';
  const missed = missedBy(m);
  return (
    <li ref={line} className={css['line']} data-mine={mine ? '' : undefined} data-joined={joined ? '' : undefined} data-message={m.id}>
      {author && <span className={css['author']}><Name pubkey={m.from} /></span>}
      <span className="sr-only">
        {mine ? 'You' : <Name pubkey={m.from} />}, {longTime(m.at)}:{' '}
      </span>
      <div
        ref={el}
        data-bubble=""
        className={`${css['bubble']} ${big ? css['big'] : ''}`}
        data-state={m.state}
        onContextMenu={(e) => {
          if ((e.target as Element).closest('a')) return;
          e.preventDefault();
          hold();
        }}
        onPointerDown={(e) => {
          if (e.pointerType === 'mouse') return;
          start.current = [e.clientX, e.clientY];
          cancel();
          timer.current = setTimeout(hold, HOLD_MS);
        }}
        onPointerMove={(e) => Math.hypot(e.clientX - start.current[0]!, e.clientY - start.current[1]!) > 8 && cancel()}
        onPointerUp={cancel}
        onPointerCancel={cancel}
      >
        <Body m={m} trusted={trusted || mine} />
      </div>
      {failed ? (
        <Pressable className={css['retry']} onClick={() => onRetry(m)}>
          <Icon name="alert" size={16} /> Not sent. Tap to try again
        </Pressable>
      ) : missed.length > 0 ? (
        <Pressable className={css['retry']} onClick={() => onRetry(m)}>
          <Icon name="alert" size={16} /> <span>Not delivered to <Names people={missed} />. Tap to try again</span>
        </Pressable>
      ) : (
        (receipt || m.state === 'sending') && <Receipt sending={m.state === 'sending'} />
      )}
    </li>
  );
});

function Receipt({ sending }: { sending: boolean }) {
  const waiting = sending && typeof navigator !== 'undefined' && !navigator.onLine;
  return (
    <span className={css['receipt']} data-sending={sending ? '' : undefined}>
      {waiting ? 'Will be sent when you are online' : sending ? 'Sending' : 'Sent'}
      {!sending && (
        <span className={css['tick']} aria-hidden="true">
          <span><Icon name="check" size={14} stroke={2.6} /></span>
        </span>
      )}
    </span>
  );
}
