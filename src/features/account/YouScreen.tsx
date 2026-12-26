import { links } from '@/app';
import { useAccount, useContacts, useProfile, useRelayStatuses, useTimeline, type Account } from '@/nostr';
import { Button, Group, Heading, Icon, Link, NoteRow, Row, Screen, useScreen } from '@/ui';
import css from './account.module.css';
import { useConnections } from './connections.ts';
import { ProfileHead } from './ProfileHead.tsx';
import { paths } from './paths.ts';
import { useInstall } from './platform.ts';

export default function YouScreen() {
  const account = useAccount();
  return <Screen title="You">{account && <Body account={account} />}</Screen>;
}
function Body({ account }: { account: Account }) {
  const { pubkey, backedUp } = account;
  const profile = useProfile(pubkey);
  const following = useContacts();
  const { active } = useScreen();
  const { state } = useTimeline(`profile:${pubkey}`, { filter: { kinds: [1, 6, 1068], authors: [pubkey] } });
  const recent = state.items.filter((i) => i.event).slice(0, 5);
  const install = useInstall();
  return (
    <>
      <ProfileHead
        profile={profile}
        action={
          <Link to={links.editProfile} style={{ borderRadius: 27 }}>
            <Button look="soft" tabIndex={-1} style={{ pointerEvents: 'none' }}>
              Edit profile
            </Button>
          </Link>
        }
      >
        <span style={{ display: 'flex', gap: 16, minHeight: 44, alignItems: 'center' }}>
          <Link to={links.following(pubkey)} className={css['quiet']}>
            Following {following.length}
          </Link>
          <Link to={links.followers(pubkey)} className={css['quiet']}>
            Followers
          </Link>
        </span>
      </ProfileHead>
      {!backedUp && (
        <Link to={links.backup} className={css['warn']}>
          <Icon name="key" />
          <span>
            <b>Back up your account</b>
            It only exists on this phone right now
          </span>
          <Icon name="forward" size={20} />
        </Link>
      )}
      <Group>
        <Row to={links.saved} start={<Icon name="bookmark" />} title="Saved" />
        <Row to={links.lists} start={<Icon name="list" />} title="Lists" sub="Feeds of people you choose" />
        <Connections active={active} />
        {install.useful && <Row to={paths.install} start={<Icon name="phone" />} title="Add to Home Screen" />}
        <Row to={links.settings} start={<Icon name="settings" />} title="Settings" />
      </Group>
      {recent.length > 0 && (
        <>
          <Heading>Your notes</Heading>
          {recent.map((i) => (
            <NoteRow key={i.id} note={i.event!} {...(i.repost ? { repostedBy: pubkey } : {})} />
          ))}
          <Link to={links.profile(pubkey)} className={css['plainLink']} style={{ color: 'var(--link)' }}>
            See all
          </Link>
        </>
      )}
    </>
  );
}
function Connections({ active }: { active: boolean }) {
  const { list } = useConnections();
  const statuses = useRelayStatuses();
  const bad = active ? list.filter((c) => statuses[c.url] === 'waiting').length : 0;
  const n = `${list.length} ${list.length === 1 ? 'connection' : 'connections'}`;
  return <Row to={links.connections} start={<Icon name="connections" />} title="Connections" sub={bad ? `${n}, ${bad} not answering` : `${n}, all working`} />;
}
