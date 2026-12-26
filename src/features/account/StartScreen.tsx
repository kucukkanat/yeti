import { useMemo, useRef, useState } from 'react';
import { nav } from '@/app';
import { client, Kind, useContacts, useEvents } from '@/nostr';
import { Button, EmptyState, Icon, Screen, toastError } from '@/ui';
import { burst, Count, haptic, move } from '@/ui/motion';
import css from './account.module.css';
import { choosePacks, type Pack } from './packs.ts';
import { colorsOf, Flock, Foot } from './parts.tsx';
import { paths } from './paths.ts';

/** First step after Start: a feed with nobody in it is a poor welcome. */
export default function StartScreen() {
  const { events, ready } = useEvents({ kinds: [Kind.FollowPack], limit: 60 });
  // Groups arrive over a second or two. Those already on screen keep their place, so nothing moves under a finger.
  const [order, setOrder] = useState<string[]>([]);
  const found = useMemo(() => choosePacks(events, client.actions.isMuted), [events]);
  const fresh = found.filter((p) => !order.includes(p.id));
  if (fresh.length) setOrder([...order, ...fresh.map((p) => p.id)]);
  const packs = order.flatMap((id) => found.find((p) => p.id === id) ?? []);
  const following = useContacts();
  const waiting = !ready && packs.length < 3;
  return (
    <Screen
      title="People to follow"
      titleNode=""
      footer={
        <Foot>
          <Button wide look={following.length ? 'primary' : 'soft'} onClick={() => nav.push(paths.startName)}>
            {following.length ? 'Continue' : 'Skip for now'}
          </Button>
        </Foot>
      }
    >
      <div className={css['stack']} style={{ paddingBottom: 20 }}>
        <h2 className={css['big']}>Who do you want to hear from?</h2>
        <p className={css['lead']}>
          {following.length ? (
            <>
              You follow <Count value={following.length} /> {following.length === 1 ? 'person' : 'people'}. You can change this any time.
            </>
          ) : (
            'Follow a group to fill your feed. You can change this any time.'
          )}
        </p>
      </div>
      {packs.map((p) => (
        <PackCard key={p.id} pack={p} following={following} />
      ))}
      {waiting && [0, 1, 2].slice(packs.length).map((i) => <div key={i} className={`${css['pack']} ${css['blankPack']}`} />)}
      {ready && !packs.length && (
        <EmptyState pose="search" title="No groups to show right now">
          Carry on, and find people in Discover later.
        </EmptyState>
      )}
    </Screen>
  );
}

function PackCard({ pack, following }: { pack: Pack; following: string[] }) {
  const label = useRef<HTMLSpanElement>(null);
  const on = pack.people.every((p) => following.includes(p));
  const toggle = (e: React.MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    haptic(on ? 'tick' : 'success');
    if (!on) burst(r.left + r.width / 2, r.top + r.height / 2, colorsOf(pack.people.slice(0, 6)), 14);
    if (label.current) void move(label.current).set({ scale: 0.6 }).to({ scale: 1 }, { spring: 'bouncy' });
    client.actions[on ? 'unfollow' : 'follow'](pack.people).catch(toastError);
  };
  return (
    <article className={css['pack']}>
      <div className={css['packTop']}>
        <Flock people={pack.people.slice(0, 4)} gather={on} />
        <Button look={on ? 'soft' : 'primary'} aria-label={`${on ? 'Following everyone' : 'Follow all'} in ${pack.title}`} onClick={toggle}>
          <span ref={label} style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
            {on && <Icon name="check" size={18} stroke={2.6} />}
            {on ? 'Following' : 'Follow all'}
          </span>
        </Button>
      </div>
      <h3 className={css['packTitle']}>{pack.title}</h3>
      {pack.about && <p>{pack.about}</p>}
      <p className={css['quiet']}>{pack.people.length} people</p>
    </article>
  );
}
