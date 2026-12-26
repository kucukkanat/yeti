import { links, nav } from '@/app';
import { Button, Screen, useScreen } from '@/ui';
import css from './account.module.css';
import { Foot, Yeti } from './parts.tsx';
import { installed, platform } from './platform.ts';

/** Comes up by itself once an account is worth keeping. See service.ts for when. */
export function BackupPrompt() {
  const { close } = useScreen();
  return (
    <Screen title="Backup" header={false}>
      <div className={`${css['stack']} ${css['center']}`} style={{ paddingBottom: 4 }}>
        <Yeti pose="carry" size={150} />
        <h2 className={css['big']} style={{ fontSize: 32 }}>
          Do not lose your account
        </h2>
        <p className={css['lead']}>{platform() === 'ios' && !installed() ? 'It only exists in this browser, which may clear it when you stay away for a week. A backup takes a minute.' : 'It only exists on this phone. A backup takes a minute.'}</p>
      </div>
      <Foot>
        {/* Takes the place of this sheet, so going back leads to where you were. */}
        <Button wide onClick={() => nav.replace(links.backup)}>
          Back up now
        </Button>
        <Button look="plain" style={{ minHeight: 48 }} onClick={close}>
          Remind me later
        </Button>
      </Foot>
    </Screen>
  );
}
