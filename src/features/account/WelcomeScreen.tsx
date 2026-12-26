import { useEffect, useState } from 'react';
import { APP_NAME } from '@/config';
import { links, nav } from '@/app';
import { client } from '@/nostr';
import { Button, Link, Screen, toastError } from '@/ui';
import { haptic } from '@/ui/motion';
import css from './account.module.css';
import { Yeti } from './parts.tsx';
import { starters } from './packs.ts';
import { paths } from './paths.ts';
import { installed, platform } from './platform.ts';

/** Shown instead of the tabs until there is an account. Start makes one on the device; there is nothing to fill in. */
export default function WelcomeScreen() {
  const [busy, setBusy] = useState(false);
  // While someone looks around here, the next screen gets ready.
  useEffect(() => starters.prepare(), []);
  const start = async () => {
    setBusy(true);
    haptic('success');
    try {
      await client.session.createAccount();
      nav.push(paths.start);
      void client.actions.announceNewAccount().catch(() => undefined);
    } catch (e) {
      toastError(e, 'An account could not be made in this browser. Private browsing can cause this.');
      setBusy(false);
    }
  };
  // On an iPhone the installed app has its own storage: an account made in Safari does not move with it.
  const first = platform() === 'ios' && !installed();
  return (
    <Screen title={APP_NAME} header={false} scroll={false} background="var(--bg)">
      <div className={css['welcome']}>
        <div className={css['stage']}>
          <Yeti pose="wave" size={230} />
        </div>
        <h1 style={{ fontSize: 46, fontWeight: 'var(--weight-title)', lineHeight: 1, letterSpacing: '-1.6px' }}>{APP_NAME}</h1>
        <p style={{ fontSize: 22, lineHeight: 1.25, marginBottom: 10 }}>Short notes from people you choose. No ranking, no ads.</p>
        {first && (
          <Link to={paths.install} className={css['plainLink']} style={{ textDecoration: 'underline', textUnderlineOffset: 3 }}>
            Put it on your Home Screen first
          </Link>
        )}
        <Button wide disabled={busy} onClick={() => void start()}>
          Start
        </Button>
        <Link to={links.signIn} className={css['plainLink']}>
          I already have an account
        </Link>
      </div>
    </Screen>
  );
}
