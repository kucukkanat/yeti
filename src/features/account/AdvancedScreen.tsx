import { useState } from 'react';
import { client, Kind, mediaServers, npub, shortNpub, tagValues, useAccount, useReplaceable, type Account } from '@/nostr';
import { Button, Footnote, Group, Heading, Icon, Row, Screen, Switch, TextField, toast, toastError, useScreen } from '@/ui';
import { nav } from '@/app';
import { haptic } from '@/ui/motion';
import css from './account.module.css';
import { hostOf, useConnections } from './connections.ts';
import { copy, Foot, HoldButton } from './parts.tsx';
import { webAddress } from './profile-fields.ts';

/** One level deeper: the words and controls other nostr apps use. */
export default function AdvancedScreen() {
  const account = useAccount();
  return <Screen title="Advanced">{account && <Body account={account} />}</Screen>;
}
function Body({ account }: { account: Account }) {
  const id = npub(account.pubkey);
  const how = { local: 'Kept on this device, encrypted', nip07: 'Kept by your browser extension', nip46: 'Kept by your signer' }[account.kind];
  return (
    <>
      <Heading>Keys</Heading>
      <Group>
        <Row start={<Icon name="person" />} title="Public key (npub)" sub={shortNpub(account.pubkey)} end={<Icon name="copy" size={20} />} onClick={() => void copy(id, 'Public key copied')} />
        {account.kind === 'local' ? (
          <Row start={<Icon name="key" />} title="Private key (nsec)" sub={how} onClick={() => nav.present(<SecretSheet />, 'Private key')} />
        ) : (
          <Row start={<Icon name="key" />} title="Private key" sub={how} />
        )}
      </Group>
      <Heading>Message inbox</Heading>
      <Inbox pubkey={account.pubkey} />
      <Heading>Media server</Heading>
      <Media key={account.pubkey} />
    </>
  );
}

/** NIP-17: where others deliver private messages (kind 10050). */
function Inbox({ pubkey }: { pubkey: string }) {
  const event = useReplaceable(Kind.DmRelays, pubkey);
  const { list } = useConnections();
  const [wanted, setWanted] = useState<string[] | null>(null);
  const stored = event ? [...new Set(tagValues(event, 'relay').flatMap((u) => client.pool.normalize(u) ?? []))] : [];
  const on = wanted ?? stored;
  const all = [...new Set([...stored, ...list.map((c) => c.url)])];
  const toggle = async (url: string, value: boolean) => {
    const next = value ? [...on, url] : on.filter((u) => u !== url);
    if (!next.length) return toast('Keep at least one, or nobody can message you.');
    haptic();
    setWanted(next);
    try {
      await client.actions.setDmRelays(next);
    } catch (e) {
      toastError(e);
    } finally {
      setWanted(null);
    }
  };
  return (
    <>
      <Group>
        {all.map((url) => (
          <Row key={url} title={hostOf(url)} end={<Switch label={`Receive messages at ${hostOf(url)}`} checked={on.includes(url)} onChange={(v) => void toggle(url, v)} />} />
        ))}
      </Group>
      <Footnote>Relays where others drop private messages for you. Two or three is best.</Footnote>
    </>
  );
}

/** Blossom servers (kind 10063). One is enough for nearly everyone; others in the list are kept as spares. */
function Media() {
  const current = mediaServers(client);
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const url = webAddress(text ?? '');
    if (!url) return setError('That is not a web address.');
    setBusy(true);
    try {
      const server = url.replace(/\/+$/, '');
      await client.actions.editList(Kind.MediaServers, (tags) => [['server', server], ...tags.filter((t) => t[0] !== 'server' || t[1]?.replace(/\/+$/, '') !== server)]);
      haptic('success');
      toast('Saved');
      setText(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <form
        className={css['beside']}
        style={{ padding: '0 14px' }}
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) void save();
        }}
      >
        <TextField
          aria-label="Media server"
          inputMode="url"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          value={text ?? current[0] ?? ''}
          error={error}
          onChange={(e) => {
            setText(e.target.value);
            setError(null);
          }}
        />
        <Button type="submit" disabled={busy || text === null || !text.trim() || text === current[0]}>
          Save
        </Button>
      </form>
      <Footnote>Photos and videos you post are stored on this Blossom server.</Footnote>
    </>
  );
}

function SecretSheet() {
  const { close } = useScreen();
  const [secret, setSecret] = useState<string | null>(null);
  return (
    <Screen title="Private key" dismiss="Close">
      <div className={css['stack']}>
        <p className={css['lead']}>Whoever has this key is you, for good. It cannot be changed. Never paste it into a website or send it to anyone, whatever they say.</p>
        <p className={css['quiet']}>To move to another phone, a backup is safer: it is encrypted.</p>
        {secret && <div className={css['code']}>{secret}</div>}
      </div>
      <Foot>
        {secret ? (
          <>
            <Button wide look="soft" onClick={() => void copy(secret, 'Private key copied')}>
              Copy
            </Button>
            <Button look="plain" style={{ minHeight: 48 }} onClick={close}>
              Done
            </Button>
          </>
        ) : (
          <HoldButton again="Press again to show it" onDone={() => void client.session.exportSecret().then(setSecret, toastError)}>
            Hold to show the key
          </HoldButton>
        )}
      </Foot>
    </Screen>
  );
}
