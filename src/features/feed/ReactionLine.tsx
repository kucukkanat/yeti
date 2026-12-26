import { links } from '@/app';
import { useNoteStats, type NostrEvent } from '@/nostr';
import { Link, Mine } from '@/ui';
import css from './thread.module.css';

const several = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** What people reacted with. Leads to who they are. */
export function ReactionLine({ note }: { note: NostrEvent }) {
  const { likes, reposts, emoji } = useNoteStats(note.id);
  if (!likes && !reposts) return null;
  return (
    <Link to={links.reactions(note)} className={css['reactions']}>
      {emoji.slice(0, 5).map((e) => (
        <span key={e.text} className={css['reaction']}>
          <Mine reaction={e} size={18} /> {e.count}
        </span>
      ))}
      <span>{[likes && several(likes, 'reaction'), reposts && several(reposts, 'repost')].filter(Boolean).join(', ')}</span>
    </Link>
  );
}
