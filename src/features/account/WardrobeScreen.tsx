import { links, nav } from '@/app';
import { useAccount } from '@/nostr';
import { Footnote, Icon, little, Mascot, Pressable, Screen, setPref, usePrefs, type Wear } from '@/ui';
import { haptic } from '@/ui/motion';
import css from './account.module.css';
import { useEarned, type Earned } from './earned.ts';

interface Piece {
  wear: Wear;
  title: string;
  sub: string;
  needs?: keyof Earned;
  /** How to get it. */
  how?: string;
  to?: string;
}
const PIECES: Piece[] = [
  { wear: 'auto', title: 'By the season', sub: 'He looks out of the window first' },
  { wear: 'scarf', title: 'Just the scarf', sub: 'In your colour' },
  { wear: 'beanie', title: 'Beanie', sub: 'For your first note', needs: 'beanie', how: 'Write your first note', to: links.compose() },
  { wear: 'helmet', title: 'Miner’s helmet', sub: 'For a buried treasure: your backup', needs: 'helmet', how: 'Back up your account', to: links.backup },
  { wear: 'gold', title: 'Golden scarf', sub: 'For a year on nostr', needs: 'gold', how: 'Comes after a year on nostr' },
];

/** What the yeti wears. Some of it has to be earned first. */
export default function WardrobeScreen() {
  const { wear } = usePrefs();
  const earned = useEarned();
  const young = little(useAccount()) !== undefined;
  return (
    <Screen title="Your yeti">
      <div className={css['fitting']}>
        <Mascot size={230} grown pokeable />
      </div>
      <div role="radiogroup" aria-label="What he wears" className={css['wardrobe']}>
        {PIECES.map((p) => {
          const locked = !!p.needs && !earned?.[p.needs];
          return (
            <Pressable
              key={p.wear}
              role="radio"
              aria-checked={wear === p.wear}
              className={css['piece']}
              data-locked={locked ? '' : undefined}
              aria-disabled={locked && !p.to}
              onClick={() => {
                if (locked) {
                  if (p.to && earned) nav.push(p.to);
                  return;
                }
                haptic();
                setPref('wear', p.wear);
              }}
            >
              <span>
                <b>{p.title}</b>
                <span className={css['quiet']}>{locked ? p.how : p.sub}</span>
              </span>
              {wear === p.wear ? <Icon name="check" /> : locked ? <Icon name="key" size={20} /> : null}
            </Pressable>
          );
        })}
      </div>
      <Footnote>{young ? 'Yours is still little. He wears these when he has grown up, in a few weeks.' : 'You see his clothes when he stands about and when he reads. For work he puts on something else.'}</Footnote>
    </Screen>
  );
}
