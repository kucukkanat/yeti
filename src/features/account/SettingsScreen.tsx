import { useState } from 'react';
import { APP_NAME, PUSH_SERVER } from '@/config';
import { links, nav } from '@/app';
import { client, useAccount, useSession, useProfile, type Account } from '@/nostr';
import { ActionSheet, Avatar, Footnote, Group, Heading, Icon, Name, Row, Screen, setPref, Switch, toastError, usePrefs, type FeedMode } from '@/ui';
import { haptic } from '@/ui/motion';
import css from './account.module.css';
import { Segments } from './parts.tsx';
import { paths } from './paths.ts';
import { platform, useInstall } from './platform.ts';
import { SignOutSheet } from './SignOutSheet.tsx';

const arch = 'M0 9C0 3 3 0 7 0s7 3 7 9v6H0z';
const PICTURE: Record<FeedMode, React.ReactNode> = {
  deck: (
    <svg viewBox="0 0 72 112" aria-hidden="true">
      <rect width="72" height="112" rx="16" fill="#10162F" />
      <path d="M0 16A16 16 0 0 1 16 0h40a16 16 0 0 1 16 16v66H0z" fill="#8CE0BC" />
      <path d="M0 86h72v10a16 16 0 0 1-16 16H16a16 16 0 0 1-16-16z" fill="#FFB3D4" />
      <path d={arch} transform="translate(10 12)" fill="#2F7D5B" />
      <path d="M11 42h48M11 52h50M11 62h30" stroke="#10162F" strokeWidth="6" strokeLinecap="round" />
    </svg>
  ),
  perched: (
    <svg viewBox="0 0 72 112" aria-hidden="true">
      <rect width="72" height="112" rx="16" fill="#FFF" />
      <path d="M0 16A16 16 0 0 1 16 0h40a16 16 0 0 1 16 16v20H0z" fill="#FF7A50" />
      {['#2F7D5B', '#3B57D9', '#D6336C'].map((c, i) => (
        <path key={c} d={arch} transform={`translate(${10 + i * 19} 21)`} fill={c} />
      ))}
      <path d="M12 52h30M12 72h34M12 92h26" stroke="#25100A" strokeWidth="5" strokeLinecap="round" />
      <path d="M12 60h46M12 80h42M12 100h36" stroke="#CDBFBA" strokeWidth="4" strokeLinecap="round" />
    </svg>
  ),
};

export default function SettingsScreen() {
  const { feedMode, theme, calmMotion, haptics, sounds } = usePrefs();
  const { useful } = useInstall();
  const account = useAccount();
  const modes: { value: FeedMode; label: string; sub: string }[] = [
    { value: 'deck', label: 'One at a time', sub: 'One note fills the screen' },
    { value: 'perched', label: 'Perched', sub: 'A list you scroll' },
  ];
  return (
    <Screen title="Settings">
      <Heading>Feed</Heading>
      <div role="radiogroup" aria-label="Feed" className={css['modes']}>
        {modes.map((m) => (
          <button
            key={m.value}
            type="button"
            role="radio"
            aria-checked={feedMode === m.value}
            className={css['mode']}
            onClick={() => {
              haptic();
              setPref('feedMode', m.value);
            }}
          >
            {PICTURE[m.value]}
            <b>{m.label}</b>
            <span className={css['quiet']}>{m.sub}</span>
          </button>
        ))}
      </div>
      <Heading>Appearance</Heading>
      <Segments
        label="Appearance"
        value={theme}
        options={[
          { value: 'system', label: 'Automatic' },
          { value: 'light', label: 'Light' },
          { value: 'dark', label: 'Dark' },
        ]}
        onChange={(v) => setPref('theme', v)}
      />
      <div style={{ height: 14 }} />
      <Group>
        <Row title="Calm motion" sub="Fades instead of bounces" end={<Switch label="Calm motion" checked={calmMotion} onChange={(v) => setPref('calmMotion', v)} />} />
        {platform() !== 'desktop' && (
          <Row
            title="Touch feedback"
            sub="Small ticks when you tap"
            end={
              <Switch
                label="Touch feedback"
                checked={haptics}
                onChange={(v) => {
                  setPref('haptics', v);
                  haptic();
                }}
              />
            }
          />
        )}
        <Row
          title="Sounds"
          sub="Soft taps and chimes"
          end={
            <Switch
              label="Sounds"
              checked={sounds}
              onChange={(v) => {
                setPref('sounds', v);
                haptic(v ? 'success' : 'tick');
              }}
            />
          }
        />
      </Group>
      <Heading>App</Heading>
      <Group>
        {PUSH_SERVER && <Row to={paths.notifications} start={<Icon name="bell" />} title="Notifications" sub="Replies, mentions, likes" />}
        <Row to={links.connections} start={<Icon name="connections" />} title="Connections" sub="Where your notes are kept" />
        {useful && <Row to={paths.install} start={<Icon name="phone" />} title="Add to Home Screen" sub={`Open ${APP_NAME} like any other app`} />}
        <Row to={links.muted} start={<Icon name="mute" />} title="Muted" sub="People, words, topics, conversations" />
        <Row to={paths.advanced} start={<Icon name="settings" />} title="Advanced" sub="Account key, public address, storage" />
      </Group>
      <Heading>Account</Heading>
      {account && <Accounts current={account} />}
    </Screen>
  );
}

function Accounts({ current }: { current: Account }) {
  const { accounts } = useSession();
  const [busy, setBusy] = useState(false);
  const add = () =>
    nav.present(
      <ActionSheet
        title="Add an account"
        actions={[
          { label: 'Sign in', detail: 'With an account key, a backup or a signer', icon: 'key', run: () => nav.push(links.signIn) },
          {
            label: 'Start a new one',
            detail: 'Separate from this one',
            icon: 'plus',
            run: () => {
              if (busy) return;
              setBusy(true);
              nav.popToRoot(() => {
                client.session
                  .createAccount()
                  .then(() => {
                    nav.push(paths.start);
                    return client.actions.announceNewAccount().catch(() => undefined);
                  })
                  .catch(toastError);
              });
            },
          },
        ]}
      />,
      'Add an account',
    );
  return (
    <>
      <Group>
        {accounts.length > 1 &&
          accounts.map((a) => (
            <AccountRow key={a.pubkey} account={a} current={a.pubkey === current.pubkey} />
          ))}
        <Row to={links.backup} start={<Icon name="shield" />} title="Backup" sub={current.kind !== 'local' ? 'Kept by your signer' : current.backedUp ? 'You have one' : 'You have none yet'} />
        <Row start={<Icon name="plus" />} title="Add another account" onClick={add} />
        <Row title="Sign out" danger onClick={() => nav.present(<SignOutSheet account={current} />, 'Sign out')} />
      </Group>
      {current.kind === 'local' && !current.backedUp && <Footnote>Signing out without a backup deletes your account for good.</Footnote>}
    </>
  );
}
function AccountRow({ account, current }: { account: Account; current: boolean }) {
  const { address } = useProfile(account.pubkey);
  return (
    <Row
      start={<Avatar pubkey={account.pubkey} size={40} />}
      title={<Name pubkey={account.pubkey} />}
      {...(address ? { sub: address } : {})}
      end={current ? <Icon name="check" /> : 'Switch'}
      onClick={() => {
        if (!current) nav.popToRoot(() => client.session.switchTo(account.pubkey));
      }}
    />
  );
}
