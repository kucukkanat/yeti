import { useEffect, useState } from 'react';
import { APP_NAME } from '@/config';
import { client, useMe } from '@/nostr';
import { Footnote, Group, Icon, Row, Screen, Switch, toastError } from '@/ui';
import { paths } from './paths.ts';
import { endPush, messagesHeard, PUSH_DEFAULTS, pushSupport, readPush, setPush, type PushPrefs } from './push.ts';

const KINDS: { key: keyof PushPrefs; title: string; sub: string }[] = [
  { key: 'replies', title: 'Replies', sub: 'Someone answers your note' },
  { key: 'mentions', title: 'Mentions', sub: 'Someone names or quotes you' },
  { key: 'likes', title: 'Likes and reposts', sub: 'Someone enjoys your note' },
  { key: 'messages', title: 'Private messages', sub: 'Says that one came, not from whom' },
];

export default function NotificationsScreen() {
  const me = useMe();
  const support = pushSupport();
  /** Undefined while it is not known yet, null when off. */
  const [prefs, setPrefs] = useState<PushPrefs | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (me && support === 'yes') readPush(client, me).then(setPrefs, () => setPrefs(null));
  }, [me, support]);

  const listening = !!prefs?.messages && !busy;
  const [heard, setHeard] = useState(true);
  useEffect(() => {
    if (!me || !listening) return;
    let stop = false;
    // The server needs a moment to ask the relays.
    const t = setTimeout(() => messagesHeard(client, me).then((ok) => !stop && setHeard(ok), () => undefined), 5000);
    return () => {
      stop = true;
      clearTimeout(t);
    };
  }, [me, listening]);

  const change = (next: PushPrefs | null) => {
    if (busy || !me) return;
    const before = prefs;
    setBusy(true);
    setPrefs(next);
    (next ? setPush(client, me, next) : endPush(client, me))
      .catch((e: unknown) => {
        setPrefs(before);
        toastError(e);
      })
      .finally(() => setBusy(false));
  };

  return (
    <Screen title="Notifications">
      {support === 'install' && (
        <Group>
          <Row to={paths.install} start={<Icon name="phone" />} title="Add to Home Screen first" sub={`iPhones only notify you about apps that are there. Then open ${APP_NAME} from it.`} />
        </Group>
      )}
      {support === 'no' && <Footnote>This browser cannot show notifications.</Footnote>}
      {support === 'yes' && (
        <>
          <Group>
            <Row
              start={<Icon name="bell" />}
              title="Notifications"
              sub="Also while the app is closed"
              end={<Switch label="Notifications" checked={!!prefs} onChange={(on) => change(on ? PUSH_DEFAULTS : null)} />}
            />
          </Group>
          {prefs && (
            <>
              <div style={{ height: 14 }} />
              <Group>
                {KINDS.map(({ key, title, sub }) => (
                  <Row key={key} title={title} sub={sub} end={<Switch label={title} checked={!!prefs[key]} onChange={(on) => change({ ...prefs, [key]: on })} />} />
                ))}
              </Group>
            </>
          )}
          {listening && !heard && <Footnote>None of your message relays lets the server listen, so these alerts will not come. You can change them under Advanced.</Footnote>}
          <Footnote>
            A server of {APP_NAME} watches for notes that name you, and learns your public address and your choices here.
            {prefs?.messages && ' It sees when private messages arrive for you, but never who wrote them or what they say. That is why strangers and muted people can cause an alert too, and so can messages you send from other apps.'}
          </Footnote>
        </>
      )}
    </Screen>
  );
}
