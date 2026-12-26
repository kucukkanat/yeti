import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { links } from '@/app';
import { longTime, shortTime } from '@/lib/time';
import { npub, useMe } from '@/nostr';
import { Avatar, calm, Dot, move, Name, Row } from '@/ui';
import css from './messages.module.css';
import { unreadCount, type Conversation } from './model';
import { lastOf, preview } from './text';

export const chatPath = (key: string) => (key.includes(',') ? `/messages/${key.split(',').map(npub).join(',')}` : links.chat(key));

/** One or more people, by name. */
export function Names({ people }: { people: string[] }) {
  const me = useMe();
  if (people.length === 1 && people[0] === me) return <>Notes to self</>;
  return (
    <>
      {people.slice(0, 3).map((p, i) => (
        <span key={p}>
          {i > 0 && ', '}
          <Name pubkey={p} />
        </span>
      ))}
      {people.length > 3 && ` and ${people.length - 3} more`}
    </>
  );
}
export function Faces({ people, size }: { people: string[]; size: number }) {
  if (people.length === 1) return <Avatar pubkey={people[0]!} size={size} />;
  return (
    <span className={css['pair']} style={{ width: size, height: size }}>
      {people.slice(0, 2).map((p) => (
        <Avatar key={p} pubkey={p} size={Math.round(size * 0.68)} />
      ))}
    </span>
  );
}

export function ConversationRow({ c, baseline }: { c: Conversation; baseline: number }) {
  const me = useMe() ?? '';
  const last = lastOf(c);
  const unread = unreadCount(c, me, baseline);
  return (
    <Row
      to={chatPath(c.key)}
      start={<Faces people={c.people} size={46} />}
      title={<Names people={c.people} />}
      sub={
        <>
          {last.state === 'failed' && <b className={css['problem']}>Not sent: </b>}
          {last.state === 'sending' && <span className={css['sendingWord']}>Sending: </span>}
          {last.from === me && !last.state?.match(/failed|sending/) && c.key !== me && 'You: '}
          {preview(last)}
        </>
      }
      clip
      end={
        <>
          <time dateTime={new Date(last.at * 1000).toISOString()} title={longTime(last.at)}>
            {shortTime(last.at)}
          </time>
          {unread ? <Dot label={`${unread} unread`} /> : <span className={css['noDot']} />}
        </>
      }
    />
  );
}

/** Rows that change place glide there instead of jumping. */
export function Reorder({ items }: { items: { key: string; node: ReactNode }[] }) {
  const root = useRef<HTMLDivElement>(null);
  const tops = useRef(new Map<string, number>());
  const order = items.map((i) => i.key).join('|');
  useLayoutEffect(() => {
    const before = tops.current;
    const now = new Map<string, number>();
    for (const el of root.current!.children as HTMLCollectionOf<HTMLElement>) {
      const key = el.dataset['row']!;
      now.set(key, el.offsetTop);
      const old = before.get(key);
      if (calm() || !before.size) continue;
      if (old === undefined) void move(el).set({ scale: 0.92, opacity: 0 }).to({ scale: 1, opacity: 1 }, { spring: 'bouncy' });
      else if (old !== el.offsetTop) void move(el).set({ y: old - el.offsetTop + move(el).get('y') }).to({ y: 0 }, { spring: 'snappy' });
    }
    tops.current = now;
  }, [order]);
  return (
    <div ref={root} className={css['rows']}>
      {items.map((i) => (
        <div key={i.key} data-row={i.key}>
          {i.node}
        </div>
      ))}
    </div>
  );
}
