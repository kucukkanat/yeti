import { useRef, useState } from 'react';
import { client, Kind, useMe, useReplaceable, type ProfileFields } from '@/nostr';
import { Button, Screen, TextArea, TextField, toast, toastError, useScreen } from '@/ui';
import { haptic } from '@/ui/motion';
import css from './account.module.css';
import { PhotoButton } from './parts.tsx';
import { isAddress, nameFields, rawProfile, webAddress } from './profile-fields.ts';

export default function EditProfileScreen() {
  const me = useMe();
  return me && <Form me={me} />;
}
function Form({ me }: { me: string }) {
  const { close } = useScreen();
  const raw = rawProfile(useReplaceable(Kind.Profile, me));
  const now = { name: raw['display_name'] || raw['name'] || '', about: raw['about'] ?? '', website: raw['website'] ?? '', address: raw['nip05'] ?? '' };
  // Only what was touched, so a newer profile arriving meanwhile is not overwritten.
  const [edit, setEdit] = useState<Partial<typeof now>>({});
  const v = { ...now, ...edit };
  const photo = useRef<Promise<string | null> | null>(null);
  const [picked, setPicked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const website = webAddress(v.website);
  const errors = { website: website === null ? 'That is not a web address.' : null, address: isAddress(v.address.trim()) ? null : 'It should look like name@example.com.' };
  const dirty = picked || (Object.keys(edit) as (keyof typeof now)[]).some((k) => edit[k] !== now[k]);
  const set = (k: keyof typeof now) => (e: { target: { value: string } }) => setEdit((x) => ({ ...x, [k]: e.target.value }));

  const save = async () => {
    setTried(true);
    if (errors.website || errors.address) return;
    setBusy(true);
    try {
      const picture = picked ? await photo.current?.catch(() => undefined) : undefined;
      const fields: ProfileFields = {
        ...(edit.name !== undefined ? nameFields(raw, edit.name) : {}),
        ...(edit.about !== undefined ? { about: edit.about.trim() } : {}),
        ...(edit.website !== undefined ? { website: website! } : {}),
        ...(edit.address !== undefined ? { nip05: edit.address.trim() } : {}),
        ...(typeof picture === 'string' ? { picture } : {}),
      };
      if (Object.keys(fields).length) await client.actions.updateProfile(fields);
      haptic('success');
      toast('Profile saved');
      close();
    } catch (e) {
      toastError(e);
      setBusy(false);
    }
  };
  return (
    <Screen
      title="Edit profile"
      action={
        <Button type="submit" form="edit-profile" disabled={!dirty || busy}>
          {busy ? 'Saving' : 'Save'}
        </Button>
      }
    >
      <form
        id="edit-profile"
        noValidate
        className={css['stack']}
        style={{ '--ring': 'var(--bg-sheet)' } as React.CSSProperties}
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy && dirty) void save();
        }}
      >
        <PhotoButton
          pubkey={me}
          size={120}
          picture={raw['picture']}
          onPicked={(url) => {
            photo.current = url;
            setPicked(true);
            // A failed upload has already said so; there is then nothing to save.
            url.catch(() => setPicked(false));
          }}
        />
        <TextField label="Name" autoComplete="nickname" autoCapitalize="words" maxLength={60} value={v.name} onChange={set('name')} />
        <TextArea label="About you" rows={4} maxLength={1000} value={v.about} onChange={set('about')} />
        <TextField label="Website" type="url" inputMode="url" autoComplete="url" autoCapitalize="none" placeholder="example.com" value={v.website} onChange={set('website')} error={tried ? errors.website : null} />
        <TextField label="Verified address" type="email" inputMode="email" autoCapitalize="none" autoCorrect="off" placeholder="name@example.com" value={v.address} onChange={set('address')} error={tried ? errors.address : null} hint="If a website has given you one. Leave it empty otherwise." />
      </form>
    </Screen>
  );
}
