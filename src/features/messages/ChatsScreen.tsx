import { useState } from 'react';
import { links, nav } from '@/app';
import { client, Kind, useMe, useOwnKnown, useReplaceable } from '@/nostr';
import { Button, Dot, EmptyState, Footnote, Group, Icon, IconButton, Row, Screen, toast, toastError } from '@/ui';
import { useConversations, useInbox } from './hooks';
import css from './messages.module.css';
import { unreadCount } from './model';
import { ConversationRow, Names, Reorder } from './parts';

export default function ChatsScreen() {
  const me = useMe() ?? '';
  const { inbox, state } = useInbox();
  const { chats, requests, ready } = useConversations();
  const waiting = !ready || (!chats.length && !requests.length && (!state.synced || state.opening > 0) && !state.problem);
  const unreadRequests = requests.filter((c) => unreadCount(c, me, state.baseline)).length;
  return (
    <Screen title="Messages" action={<IconButton icon="write" label="New message" size={22} className={css['new']} onClick={() => nav.push(links.newChat)} />}>
      {ready && <TurnOn />}
      {state.problem && (
        <div className={css['notice']} role="alert">
          <p>{state.problem}</p>
          <Button look="soft" onClick={() => inbox?.tryOpenAgain()}>Try again</Button>
        </div>
      )}
      {waiting ? (
        <Skeleton />
      ) : (
        <>
          {requests.length > 0 && (
            <div className={css['requests']}>
              <Group>
                <Row
                  to="/messages/requests"
                  start={<span className={css['requestIcon']}><Icon name="person" /></span>}
                  title={requests.length === 1 ? '1 message request' : `${requests.length} message requests`}
                  sub={<><Names people={requests.slice(0, 3).flatMap((c) => c.people.slice(0, 1))} /></>}
                  clip
                  end={unreadRequests ? <Dot label={`${unreadRequests} unread`} /> : <Icon name="forward" size={20} />}
                />
              </Group>
            </div>
          )}
          {chats.length > 0 ? (
            <>
              <Group>
                <Reorder items={chats.map((c) => ({ key: c.key, node: <ConversationRow c={c} baseline={state.baseline} /> }))} />
              </Group>
              <Footnote>Messages are encrypted. Only you and the other person can read them.</Footnote>
            </>
          ) : (
            <EmptyState pose="nomail" title="No messages yet" action={<Button onClick={() => nav.push(links.newChat)}>New message</Button>}>
              Messages are encrypted. Only you and the other person can read them.
            </EmptyState>
          )}
        </>
      )}
    </Screen>
  );
}

/** People who came from an app without private messages have no address to write to. */
function TurnOn() {
  const me = useMe();
  const list = useReplaceable(Kind.DmRelays, me);
  const [busy, setBusy] = useState(false);
  const known = useOwnKnown(Kind.DmRelays);
  // Not having seen a list yet is no reason to make one.
  if (list || !me || !known) return null;
  const go = async () => {
    setBusy(true);
    try {
      await client.actions.turnOnMessages();
      toast('Messages are on.');
    } catch (e) {
      toastError(e);
    }
    setBusy(false);
  };
  return (
    <div className={css['notice']}>
      <p>
        <b>People cannot write to you yet.</b> Turn on messages to tell others where to reach you.
      </p>
      <Button disabled={busy} onClick={() => void go()}>Turn on messages</Button>
    </div>
  );
}

const Skeleton = () => (
  <div role="status" aria-label="Loading messages">
    <Group>
      {[62, 40, 54].map((w, i) => (
        <div key={i} className={css['ghost']} aria-hidden="true">
          <i />
          <span>
            <b style={{ width: `${w}%` }} />
            <b style={{ width: `${w + 28}%` }} />
          </span>
        </div>
      ))}
    </Group>
  </div>
);
