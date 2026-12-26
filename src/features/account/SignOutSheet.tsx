import { links, nav } from '@/app';
import { client, type Account } from '@/nostr';
import { Button, Screen, toast, toastError, useScreen } from '@/ui';
import css from './account.module.css';
import { Foot, HoldButton } from './parts.tsx';
import { endPush } from './push.ts';

/** Signing out deletes the key from this device, so it matters a lot whether there is another copy. */
export function SignOutSheet({ account }: { account: Account }) {
  const { close } = useScreen();
  const out = () =>
    nav.popToRoot(() => {
      // Not waited for: signing out must also work while the server does not answer.
      void endPush(client, account.pubkey).catch(() => undefined);
      client.session.signOut(account.pubkey).then(() => toast('Signed out'), toastError);
    });
  if (account.kind === 'local' && !account.backedUp)
    return (
      <Screen title="Sign out" header={false}>
        <div className={css['stack']}>
          <h2 className={css['big']} style={{ fontSize: 32 }}>
            You have no backup
          </h2>
          <p className={css['lead']}>This phone holds the only copy of your account. If you sign out now, nobody can get it back.</p>
        </div>
        <Foot>
          <Button wide onClick={() => nav.replace(links.backup)}>
            Back up first
          </Button>
          <HoldButton again="Press again to delete it for good" onDone={out}>
            Hold to sign out and lose it
          </HoldButton>
          <Button look="plain" style={{ minHeight: 48 }} onClick={close}>
            Cancel
          </Button>
        </Foot>
      </Screen>
    );
  return (
    <Screen title="Sign out" header={false}>
      <div className={css['stack']}>
        <h2 className={css['big']} style={{ fontSize: 32 }}>
          Sign out?
        </h2>
        <p className={css['lead']}>
          {account.kind === 'local' ? 'Your account and its messages leave this device. To come back you need your account key, or your backup and its password.' : 'Your account leaves this device. You can come back with your signer.'}
        </p>
      </div>
      <Foot>
        <Button wide look="danger" onClick={out}>
          Sign out
        </Button>
        <Button look="plain" style={{ minHeight: 48 }} onClick={close}>
          Cancel
        </Button>
      </Foot>
    </Screen>
  );
}
