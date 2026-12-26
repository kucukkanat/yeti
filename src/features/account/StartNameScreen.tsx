import { useRef, useState } from 'react';
import { nav } from '@/app';
import { client, useMe, useProfile } from '@/nostr';
import { Button, Screen, TextField, toastError } from '@/ui';
import { haptic } from '@/ui/motion';
import css from './account.module.css';
import { Foot, PhotoButton } from './parts.tsx';

/** Second and last step. Both answers are optional. */
export default function StartNameScreen() {
  const me = useMe();
  return me && <Form me={me} />;
}
function Form({ me }: { me: string }) {
  const profile = useProfile(me);
  const [name, setName] = useState(profile.named ? profile.name : '');
  const [picked, setPicked] = useState(false);
  const [busy, setBusy] = useState(false);
  const photo = useRef<Promise<string> | null>(null);
  const something = !!name.trim() || picked;
  // Each group followed added notes to the feed behind this screen. It opens at the newest of them.
  const leave = () => {
    client.showAll(`home:${me}`);
    nav.popToRoot(() => nav.switchTab('home'));
  };
  const done = async () => {
    if (!something) return leave();
    setBusy(true);
    try {
      // A photo that failed has already said so, and must not hold back the name.
      const picture = await photo.current?.catch(() => null);
      const n = name.trim();
      if (n || picture) await client.actions.updateProfile({ ...(n ? { name: n, display_name: n } : {}), ...(picture ? { picture } : {}) });
      haptic('success');
      leave();
    } catch (e) {
      toastError(e);
      setBusy(false);
    }
  };
  return (
    <Screen
      title="Your name"
      titleNode=""
      footer={
        <Foot>
          <Button wide type="submit" form="start-name" look={something ? 'primary' : 'soft'} disabled={busy}>
            {busy ? 'Saving' : something ? 'Done' : 'Skip for now'}
          </Button>
        </Foot>
      }
    >
      <form
        id="start-name"
        className={css['stack']}
        onSubmit={(e) => {
          e.preventDefault();
          void done();
        }}
      >
        <h2 className={css['big']}>What should people call you?</h2>
        <PhotoButton
          pubkey={me}
          size={132}
          picture={profile.picture}
          onPicked={(url) => {
            photo.current = url;
            setPicked(true);
          }}
        />
        <TextField label="Name" data-autofocus="" autoComplete="nickname" autoCapitalize="words" enterKeyHint="done" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} hint="Any name you like. Everyone can see it, and you can change it." />
      </form>
    </Screen>
  );
}
