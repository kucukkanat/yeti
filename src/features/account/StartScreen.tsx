import { useEffect, useRef, useState } from 'react';
import { nav } from '@/app';
import { useStore } from '@/lib/store';
import { client, useContacts } from '@/nostr';
import { Button, EmptyState, Icon, Mascot, Screen, toastError, type MascotPose } from '@/ui';
import { burst, Count, haptic, move } from '@/ui/motion';
import css from './account.module.css';
import { starters, type Pack } from './packs.ts';
import { colorsOf, Flock, Foot } from './parts.tsx';
import { paths } from './paths.ts';

/** First step after Start: a feed with nobody in it is a poor welcome. */
export default function StartScreen() {
  const { packs, ready } = useStore(starters.state);
  useEffect(() => starters.prepare(), []);
  const following = useContacts();
  const waiting = !ready;
  // He is glad about every group that gets followed, and looks up when one goes again.
  const groups = packs.filter((p) => p.people.every((x) => following.includes(x))).length;
  const [mood, setMood] = useState<{ pose: MascotPose; n: number; groups: number }>({ pose: 'happy', n: 0, groups });
  if (mood.groups !== groups) setMood({ pose: groups > mood.groups ? 'happy' : 'startled', n: mood.n + 1, groups });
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
        <div className={css['hello']}>
          <p className={css['lead']}>
            {following.length ? (
              <>
                You follow <Count value={following.length} /> {following.length === 1 ? 'person' : 'people'}. You can change this any time.
              </>
            ) : (
              'Follow a group to fill your feed. You can change this any time.'
            )}
          </p>
          <Mascot pose="steps" size={120} react={mood} />
        </div>
      </div>
      {packs.map((p) => (
        <PackCard key={p.id} pack={p} following={following} />
      ))}
      {waiting && [0, 1, 2].map((i) => <div key={i} className={`${css['pack']} ${css['blankPack']}`} />)}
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
