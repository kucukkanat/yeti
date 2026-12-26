import { memo, useRef, type CSSProperties } from 'react';
import { links } from '@/app';
import { cleanLine, client, useContacts, useProfile, useVerifiedAddress } from '@/nostr';
import { Avatar, authorColor, burst, Button, FollowButton, haptic, hop, Icon, Link, move, toast, toastError } from '@/ui';
import css from './discover.module.css';
import type { Pack, TopicIdea } from './suggest.ts';

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Someone with a follow button. The name opens the profile, the button stays a button. */
export const PersonRow = memo(function PersonRow({ pubkey, friends = 0 }: { pubkey: string; friends?: number }) {
  const p = useProfile(pubkey);
  const about = cleanLine(p.about, 90);
  const row = useRef<HTMLDivElement>(null);
  // The address comes first: names and descriptions can be copied, a confirmed address cannot.
  const address = useVerifiedAddress(p, row);
  const sub = friends >= 2 ? `Followed by ${friends} people you follow` : (address ?? about);
  return (
    <div ref={row} className={css['person']} data-person="">
      <Link to={links.profile(pubkey)} className={css['personLink']}>
        <span data-face="">
          <Avatar pubkey={pubkey} size={44} />
        </span>
        <span className={css['words']}>
          <b>{p.name}</b>
          {sub && <span className={css['sub']}>{sub}</span>}
        </span>
      </Link>
      <FollowButton pubkey={pubkey} />
    </div>
  );
});

export function TopicRow({ topic }: { topic: TopicIdea }) {
  return (
    <Link to={links.topic(topic.tag)} className={css['topic']}>
      <span className={css['hash']} aria-hidden="true">
        #
      </span>
      <span className={css['words']}>
        <b>{topic.tag}</b>
        {topic.people.length > 0 && <span className={css['sub']}>{topic.people.length === 1 ? <Someone pubkey={topic.people[0]!} /> : `${topic.people.length} people you follow`}</span>}
      </span>
      {topic.people.length > 0 && (
        <span className={css['faces']}>
          {topic.people.slice(0, 3).map((p) => (
            <Avatar key={p} pubkey={p} size={28} />
          ))}
        </span>
      )}
      <Icon name="forward" size={18} />
    </Link>
  );
}
const Someone = ({ pubkey }: { pubkey: string }) => <>{useProfile(pubkey).name}</>;

/** Follows everyone in a pack at once. The faces in the same [data-pack] element jump one after another. */
export function FollowAll({ people, wide = false }: { people: string[]; wide?: boolean }) {
  const contacts = useContacts();
  const label = useRef<HTMLSpanElement>(null);
  const me = client.session.pubkey;
  const fresh = people.filter((p) => p !== me && !contacts.includes(p) && !client.actions.isFollowing(p));
  const all = fresh.length === 0;
  const go = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (all) return;
    const button = e.currentTarget;
    const r = button.getBoundingClientRect();
    haptic('success');
    burst(r.left + r.width / 2, r.top + r.height / 2, fresh.slice(0, 4).map((p) => authorColor(p).body), 18);
    if (label.current) void move(label.current).set({ scale: 0.55 }).to({ scale: 1 }, { spring: 'bouncy' });
    button.closest('[data-pack]')?.querySelectorAll<HTMLElement>('[data-face]').forEach((f, i) => setTimeout(() => void hop(f, 1.1), Math.min(i, 8) * 55));
    client.actions.follow(fresh).catch(toastError);
    toast(`Following ${plural(fresh.length, 'new person', 'new people')}`, { action: { label: 'Undo', run: () => void client.actions.unfollow(fresh).catch(toastError) } });
  };
  return (
    <Button look={all ? 'soft' : 'primary'} wide={wide} aria-disabled={all} onClick={go}>
      <span ref={label} style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
        {all && <Icon name="check" size={18} stroke={2.6} />}
        {all ? 'Following' : fresh.length < people.length ? `Follow ${fresh.length} more` : 'Follow all'}
      </span>
    </Button>
  );
}

export const PackCard = memo(function PackCard({ pack }: { pack: Pack }) {
  return (
    <div className={css['pack']} data-pack="">
      <Link to={links.pack(pack.author, pack.identifier)} className={css['packLink']}>
        <span className={css['packFaces']}>
          {pack.people.slice(0, 4).map((p) => (
            <span key={p} data-face="">
              <Avatar pubkey={p} size={40} />
            </span>
          ))}
        </span>
        <b>{pack.title}</b>
        <span className={css['sub']}>{plural(pack.people.length, 'person', 'people')}</span>
      </Link>
      <FollowAll people={pack.people} />
    </div>
  );
});

/** Grey shapes in the size of what is coming, so nothing moves when it arrives. */
export const Bones = ({ rows }: { rows: number }) => (
  <div role="status" aria-label="Loading">
    {Array.from({ length: rows }, (_, i) => (
      <div key={i} className={css['person']}>
        <span className={css['bone']} style={{ width: 40, height: 42, borderRadius: '20px 20px 0 0' }} />
        <span className={css['words']}>
          <span className={css['bone']} style={{ width: `${50 - (i % 3) * 8}%`, height: 17 } as CSSProperties} />
          <span className={css['bone']} style={{ width: `${78 - (i % 2) * 14}%`, height: 14, marginTop: 7 } as CSSProperties} />
        </span>
      </div>
    ))}
  </div>
);
