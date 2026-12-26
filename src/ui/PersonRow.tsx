import { memo, useRef, type ReactNode } from 'react';
import { links } from '../lib/links.ts';
import { useProfile, useVerifiedAddress } from '../nostr/hooks.ts';
import { cleanLine } from '../nostr/profile.ts';
import { Avatar } from './Avatar.tsx';
import { Link } from './controls.tsx';
import { FollowButton } from './FollowButton.tsx';
import css from './PersonRow.module.css';

/** Someone in a list. The name opens the profile. Ends with a follow button unless `end` says otherwise. */
export const PersonRow = memo(function PersonRow({ pubkey, end }: { pubkey: string; end?: ReactNode }) {
  const p = useProfile(pubkey);
  const row = useRef<HTMLDivElement>(null);
  // A confirmed address first: names and descriptions can be copied.
  const sub = useVerifiedAddress(p, row) ?? cleanLine(p.about, 90);
  return (
    <div ref={row} className={css['person']} data-person="">
      <Link to={links.profile(pubkey)} className={css['link']}>
        <span data-face="">
          <Avatar pubkey={pubkey} size={44} />
        </span>
        <span className={css['words']}>
          <b>{p.name}</b>
          {sub && <span className={css['sub']}>{sub}</span>}
        </span>
      </Link>
      {end === undefined ? <FollowButton pubkey={pubkey} /> : end}
    </div>
  );
});
