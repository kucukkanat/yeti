import type { ReactNode } from 'react';
import type { Profile } from '@/nostr';
import { parseContent, useMe, useVerifiedAddress } from '@/nostr';
import { Avatar, RichText } from '@/ui';
import css from './account.module.css';

const host = (url: string) => {
  const u = new URL(url);
  return u.host.replace(/^www\./, '') + (u.pathname === '/' ? '' : u.pathname.replace(/\/$/, ''));
};

/** Picture, name and words of a person, the same for yourself and everyone else. */
export function ProfileHead({ profile, avatarRef, action, children }: { profile: Profile; avatarRef?: React.Ref<HTMLDivElement>; action?: ReactNode; children?: ReactNode }) {
  const address = useVerifiedAddress(profile);
  const mine = useMe() === profile.pubkey;
  return (
    <div className={css['head']} data-hero-words="">
      <div className={css['headRow']}>
        <div ref={avatarRef} data-hero="person" style={{ marginLeft: -6 }}>
          <Avatar pubkey={profile.pubkey} size={92} />
        </div>
        {action}
      </div>
      <div>
        <h2 className={css['big']} data-part="name">{profile.named ? profile.name : 'No name yet'}</h2>
        {(address || (mine && profile.address)) && (
          <div className={css['quiet']} style={{ marginTop: 4, overflowWrap: 'anywhere' }}>
            {profile.address}
            {!address && ' (not confirmed, so only you see it)'}
          </div>
        )}
      </div>
      {profile.about && (
        <p className={css['about']}>
          <RichText content={parseContent({ content: profile.about, tags: NO_TAGS })} />
        </p>
      )}
      {profile.website && (
        <a href={profile.website} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--link)', fontWeight: 700, minHeight: 32, overflowWrap: 'anywhere' }}>
          {host(profile.website)}
        </a>
      )}
      {children}
    </div>
  );
}
const NO_TAGS: string[][] = [];
