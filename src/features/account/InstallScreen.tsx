import type { ReactNode } from 'react';
import { APP_NAME } from '@/config';
import { links, nav } from '@/app';
import { useAccount } from '@/nostr';
import { Button, Icon, Screen, useScreen } from '@/ui';
import css from './account.module.css';
import { Foot } from './parts.tsx';
import { platform, useInstall } from './platform.ts';

const Step = ({ icon, children }: { icon: ReactNode; children: ReactNode }) => (
  <li>
    <span aria-hidden="true">{icon}</span>
    <span>{children}</span>
  </li>
);

/** iOS has no install button for web apps, so this shows where Apple put it. */
export default function InstallScreen() {
  const account = useAccount();
  const { prompt } = useInstall();
  const { close } = useScreen();
  const ios = platform() === 'ios';
  // Safari and the installed app do not share storage.
  const unsaved = ios && account?.kind === 'local' && !account.backedUp;
  return (
    <Screen title="Home Screen" dismiss="Close">
      <div className={css['stack']}>
        <h2 className={css['big']} style={{ fontSize: 32 }}>
          Use {APP_NAME} like any other app
        </h2>
        <p className={css['lead']}>It gets its own icon and opens full screen.</p>
        {unsaved && (
          <div className={css['card']}>
            <p>Your account stays in this browser. Make a backup first, then sign in with it in the new app.</p>
            <Button onClick={() => nav.replace(links.backup)}>Back up first</Button>
          </div>
        )}
        {!prompt && (
          <ol className={css['steps']}>
            {ios ? (
              <>
                <Step icon={<Icon name="share" />}>Tap Share in your browser. It may be behind the three dots.</Step>
                <Step icon={<Icon name="plus" />}>Scroll down and tap Add to Home Screen.</Step>
                <Step icon={<Icon name="check" />}>Tap Add, then open {APP_NAME} from your Home Screen.</Step>
              </>
            ) : (
              <>
                <Step icon={<Icon name="more" />}>Open the menu of your browser.</Step>
                <Step icon={<Icon name="plus" />}>Tap Add to Home screen or Install app.</Step>
              </>
            )}
          </ol>
        )}
      </div>
      {prompt && (
        <Foot>
          <Button wide onClick={() => void prompt().then((ok) => ok && close())}>
            Install
          </Button>
        </Foot>
      )}
    </Screen>
  );
}
