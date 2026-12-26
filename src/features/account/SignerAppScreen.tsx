import { useEffect, useMemo, useRef, useState } from 'react';
import { nav } from '@/app';
import { DEFAULT_RELAYS } from '@/config';
import type { Invitation } from '@/nostr/signers/nip46';
import { Button, Screen, Spinner, toastError } from '@/ui';
import { haptic, move } from '@/ui/motion';
import css from './account.module.css';
import { copy } from './parts.tsx';
import { platform } from './platform.ts';
import { qr } from './qr.ts';
import { addRemote } from './SignInScreen.tsx';

/** We show a link; the signer app opens or scans it and connects to us. */
export default function SignerAppScreen() {
  const [uri, setUri] = useState<string | null>(null);
  const [approve, setApprove] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const again = () => {
    setUri(null);
    setRound((n) => n + 1);
  };
  useEffect(() => {
    let gone = false;
    let i: Invitation | undefined;
    void (async () => {
      try {
        const { invite } = await import('@/nostr/signers/nip46');
        i = await invite(DEFAULT_RELAYS.slice(0, 3), { onauth: setApprove });
        if (gone) return i.cancel();
        setUri(i.uri);
        const done = await i.connected;
        i = undefined;
        if (gone) return done.signer.close?.();
        await addRemote(done);
        haptic('success');
        nav.popToRoot();
      } catch (e) {
        if (gone) return;
        toastError(e);
        again();
      }
    })();
    return () => {
      gone = true;
      i?.cancel();
    };
  }, [round]);
  const phone = platform() !== 'desktop';
  return (
    <Screen title="Signer app">
      <div className={css['stack']}>
        <p className={css['lead']}>{phone ? 'Open this in your signer app and approve it there. Then come back here.' : 'Scan this with your signer app and approve it there.'}</p>
        {uri && phone && (
          <a href={uri} rel="noopener noreferrer" style={{ display: 'block' }}>
            <Button wide tabIndex={-1} style={{ pointerEvents: 'none' }}>
              Open signer app
            </Button>
          </a>
        )}
        {uri && (
          <a href={uri} rel="noopener noreferrer" style={{ justifySelf: 'center' }}>
            <Code text={uri} />
          </a>
        )}
        {uri && (
          <Button look="soft" onClick={() => void copy(uri, 'Link copied')}>
            Copy link
          </Button>
        )}
        {approve && (
          <a href={approve} target="_blank" rel="noopener noreferrer" className={css['plainLink']} style={{ textDecoration: 'underline' }}>
            Approve at {new URL(approve).host}
          </a>
        )}
        <div role="status" style={{ display: 'grid', justifyItems: 'center' }}>
          <Spinner label="" />
          <span className={css['quiet']}>{uri ? 'Waiting for your signer' : 'Making a link'}</span>
        </div>
      </div>
    </Screen>
  );
}

function Code({ text }: { text: string }) {
  const grid = useMemo(() => qr(text), [text]);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current) void move(ref.current).set({ scale: 0.86, opacity: 0 }).to({ scale: 1, opacity: 1 }, { spring: 'bouncy' });
  }, [text]);
  const d = grid.flatMap((row, y) => row.flatMap((on, x) => (on ? [`M${x} ${y}h1v1h-1z`] : []))).join('');
  return (
    <div ref={ref} className={css['qr']}>
      <svg viewBox={`-2 -2 ${grid.length + 4} ${grid.length + 4}`} role="img" aria-label="Code for your signer app" shapeRendering="crispEdges" style={{ display: 'block', width: '100%' }}>
        <path d={d} fill="#000" />
      </svg>
    </div>
  );
}
