import { nav } from '@/app';
import { ActionSheet, Button, EmptyState, Footnote, Group, Screen, toast } from '@/ui';
import { useConversations, useInbox } from './hooks';
import { ConversationRow, Reorder } from './parts';

/** First messages from people the owner does not follow. Kept out of the list and off the badge. */
export default function RequestsScreen() {
  const { inbox, state } = useInbox();
  const { requests, ready } = useConversations();
  const clearAll = () =>
    nav.present(
      <ActionSheet
        title="Delete all requests"
        message="They are deleted from this device. The people who wrote are not told."
        actions={[
          {
            label: requests.length === 1 ? 'Delete 1 request' : `Delete ${requests.length} requests`,
            icon: 'trash',
            danger: true,
            run: () => {
              requests.forEach((c) => inbox?.clear(c.key));
              toast('Requests deleted.');
            },
          },
        ]}
      />,
      'Delete all requests',
    );
  return (
    <Screen title="Requests" action={requests.length > 0 && <Button look="plain" onClick={clearAll}>Delete all</Button>}>
      {requests.length > 0 && (
        <>
          <div style={{ height: 8 }} />
          <Group>
            <Reorder items={requests.map((c) => ({ key: c.key, node: <ConversationRow c={c} baseline={state.baseline} /> }))} />
          </Group>
          <Footnote>You do not follow these people. They cannot see whether you have read their message.</Footnote>
        </>
      )}
      {ready && !requests.length && <EmptyState pose="sleep" title="No requests">Messages from people you do not follow show up here first.</EmptyState>}
    </Screen>
  );
}
