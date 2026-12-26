import { useState } from 'react';
import { client } from '@/nostr';
import { Button, Icon, toastError } from '@/ui';
import { haptic } from '@/ui/motion';
import css from './account.module.css';
import { copy, Foot, HoldButton } from './parts.tsx';

/** The key as it is (nsec), to copy and take to any nostr app. With `onSaved` it can count as a backup, once it was copied. */
export function SecretKey({ onSaved, onClose }: { onSaved?(): void; onClose?(): void }) {
  const [secret, setSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  return (
    <>
      <div className={css['stack']}>
        <p className={css['lead']}>Whoever has this key is you, for good. It cannot be changed. Never paste it into a website or send it to anyone, whatever they say.</p>
        <p className={css['quiet']}>It works in every nostr app. Other apps can read what you copy: paste it into a password manager, then copy something else.</p>
        {secret && <div className={css['code']}>{secret}</div>}
      </div>
      <Foot>
        {secret ? (
          <>
            <Button wide look={onSaved && !copied ? 'primary' : 'soft'} onClick={() => void copy(secret, 'Private key copied').then((ok) => ok && setCopied(true))}>
              <Icon name="copy" size={20} />
              Copy the key
            </Button>
            {onSaved && (
              <Button
                wide
                look={copied ? 'primary' : 'soft'}
                disabled={!copied}
                onClick={() => {
                  haptic('success');
                  onSaved();
                }}
              >
                It is stored safely
              </Button>
            )}
            {onClose && (
              <Button look="plain" style={{ minHeight: 48 }} onClick={onClose}>
                Done
              </Button>
            )}
          </>
        ) : (
          <HoldButton again="Press again to show it" onDone={() => void client.session.exportSecret().then(setSecret, toastError)}>
            Hold to show the key
          </HoldButton>
        )}
      </Foot>
    </>
  );
}
