import { useEffect, useRef, useState } from 'react';
import { nav } from '@/app';
import { client, useListsTrouble, useRelayStatuses } from '@/nostr';
import { Button, Footnote, Group, Heading, Icon, IconButton, Row, Screen, Switch, TextField, toast, toastError, useScreen } from '@/ui';
import { haptic, move } from '@/ui/motion';
import css from './account.module.css';
import { hostOf, ping, changeConnection, useConnections, type Connection } from './connections.ts';

type Health = number | null | undefined;
const speed = (ms: number) => (ms < 400 ? 'Working, fast' : ms < 1500 ? 'Working' : 'Working, slow');
const uses = (c: Connection) => (c.read && c.write ? '' : c.read ? ' Only for reading.' : ' Only for posting.');

export default function ConnectionsScreen() {
  const { list, own, ready } = useConnections();
  const silent = useListsTrouble()?.silent ?? [];
  const statuses = useRelayStatuses();
  const [health, setHealth] = useState<Record<string, Health>>({});
  const urls = list.map((c) => c.url).join(' ');
  const check = (url: string) => void ping(url).then((ms) => setHealth((h) => ({ ...h, [url]: ms })));
  useEffect(() => {
    if (urls) urls.split(' ').forEach(check);
  }, [urls]);
  const stateOf = (url: string): 'open' | 'waiting' | 'checking' => {
    const h = health[url];
    // A live connection knows better than a question asked a while ago.
    if (statuses[url] === 'waiting' || h === null) return statuses[url] === 'open' && h !== null ? 'open' : 'waiting';
    return h === undefined ? 'checking' : 'open';
  };
  const text = (c: Connection) => {
    const s = stateOf(c.url);
    return (s === 'open' ? `${speed(health[c.url] ?? 0)}.` : s === 'waiting' ? 'Not answering.' : 'Checking.') + uses(c);
  };
  const others = Object.entries(statuses).filter(([u, s]) => s === 'open' && !list.some((c) => c.url === u)).length;
  const missing = client.router.defaults.filter((u) => !list.some((c) => c.url === u));
  const add = (url: string) => changeConnection(url, { read: true, write: true });

  return (
    <Screen title="Connections">
      <p className={css['lead']} style={{ padding: '10px 22px 18px' }}>
        Your notes are kept by independent servers. A few is plenty: if one goes away, the others still have you.
      </p>
      <Group>
        {list.map((c) => (
          <Row
            key={c.url}
            start={<span className={css['light']} data-state={stateOf(c.url)} aria-hidden="true" />}
            title={hostOf(c.url)}
            sub={text(c)}
            {...(ready ? { end: <Icon name="more" size={22} />, onClick: () => nav.present(<ConnectionSheet url={c.url} />, 'Connection') } : {})}
          />
        ))}
      </Group>
      {!ready && (
        <Footnote>
          <span role="status">
            {silent.length ? `Your own list may be on ${silent.map(hostOf).join(', ')}, which does not answer. You can make changes once it does.` : 'Looking for your own list.'}
          </span>
        </Footnote>
      )}
      {ready && !own && <Footnote>These are the standard ones. Change anything and the list becomes yours.</Footnote>}
      {ready && <Heading>Add one</Heading>}
      {ready && <Add has={(url) => list.some((c) => c.url === url)} add={add} />}
      {ready && missing.length > 0 && (
        <Group>
          {missing.map((url) => (
            <Row
              key={url}
              title={hostOf(url)}
              sub="A standard one"
              end={
                <IconButton
                  icon="plus"
                  label={`Add ${hostOf(url)}`}
                  onClick={() => {
                    haptic();
                    add(url).catch(toastError);
                  }}
                />
              }
            />
          ))}
        </Group>
      )}
      {others > 0 && <Footnote>{others === 1 ? 'One more is' : `${others} more are`} open right now to read the people you follow.</Footnote>}
    </Screen>
  );
}

function Add({ has, add }: { has(url: string): boolean; add(url: string): Promise<void> }) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Address that did not answer; adding it takes a second tap. */
  const [doubt, setDoubt] = useState<string | null>(null);
  const row = useRef<HTMLFormElement>(null);
  const fail = (m: string) => {
    setError(m);
    if (row.current) void move(row.current).kick({ x: 700 });
  };
  const submit = async () => {
    const url = client.pool.normalize(text.trim().toLowerCase().replace(/^https?:\/\//, 'wss://'));
    if (!url) return fail('That is not a server address. It looks like relay.example.com.');
    if (has(url)) return fail('You already have this one.');
    setBusy(true);
    setError(null);
    try {
      if (doubt !== url && (await ping(url)) === null) {
        setDoubt(url);
        return fail('No answer from there. Check the address, or add it anyway.');
      }
      await add(url);
      haptic('success');
      setText('');
      setDoubt(null);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      ref={row}
      className={css['beside']}
      style={{ padding: '0 14px 18px' }}
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) void submit();
      }}
    >
      <TextField
        aria-label="Server address"
        placeholder="relay.example.com"
        inputMode="url"
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="go"
        value={text}
        error={error}
        onChange={(e) => {
          setText(e.target.value);
          setError(null);
          setDoubt(null);
        }}
      />
      <Button type="submit" disabled={busy || !text.trim()}>
        {busy ? 'Checking' : doubt ? 'Add anyway' : 'Add'}
      </Button>
    </form>
  );
}

function ConnectionSheet({ url }: { url: string }) {
  const { close } = useScreen();
  const { list } = useConnections();
  const c = list.find((x) => x.url === url);
  if (!c) return <Screen title={hostOf(url)}>{null}</Screen>;
  const change = (p: Partial<Connection>) => {
    haptic();
    changeConnection(url, { read: c.read, write: c.write, ...p }).catch(toastError);
  };
  const remove = () => {
    const { read, write } = c;
    changeConnection(url, null).then(
      () => toast(`Removed ${hostOf(url)}`, { action: { label: 'Undo', run: () => void changeConnection(url, { read, write }).catch(toastError) } }),
      toastError,
    );
    close();
  };
  return (
    <Screen title={hostOf(url)} dismiss="Done">
      <Group>
        <Row title="Post here" sub="Keeps a copy of your notes" end={<Switch label="Post here" checked={c.write} onChange={(write) => (write || c.read ? change({ write }) : remove())} />} />
        <Row title="Read here" sub="Where replies to you arrive" end={<Switch label="Read here" checked={c.read} onChange={(read) => (read || c.write ? change({ read }) : remove())} />} />
        <Row start={<Icon name="trash" />} title="Remove" danger onClick={remove} />
      </Group>
    </Screen>
  );
}
