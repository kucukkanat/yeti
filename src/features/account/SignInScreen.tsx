import { useEffect, useRef, useState } from 'react';
import { href } from '@/lib/base';
import { links, nav } from '@/app';
import { client, hasExtension } from '@/nostr';
import { Button, Group, Icon, Row, Screen, Spinner, TextField, toast, toastError } from '@/ui';
import { haptic, move } from '@/ui/motion';
import css from './account.module.css';
import type { Connected } from '@/nostr/signers/nip46';
import { findBackup } from './backup.ts';
import { classify, PROBLEM } from './credentials.ts';
import { copy } from './parts.tsx';
import { paths } from './paths.ts';
import { tidyPhrase } from './phrase.ts';
import { pickFile } from './photo.ts';
import { installed, platform } from './platform.ts';

/** Forgets the session key of an earlier connection to the same account. */
export async function addRemote(c: Connected) {
  const old = client.session.state.get().accounts.find((a) => a.pubkey === c.signer.pubkey)?.data?.['key'];
  client.session.addExternal(c.signer, c.data);
  if (old && old !== c.data.key) await (await import('@/nostr/crypto')).crypt.forgetKey(old).catch(() => undefined);
}

/** One field takes whatever someone has: an account key, a backup or a signer link. */
export default function SignInScreen() {
  const [linked] = useState(() => findBackup(nav.fragment));
  const [text, setText] = useState(linked ?? '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [approve, setApprove] = useState<string | null>(null);
  const field = useRef<HTMLDivElement>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    nav.fragment = '';
    return () => void (alive.current = false);
  }, []);
  const c = classify(text);
  const change = (v: string) => {
    setText(v);
    setError(null);
  };

  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await f();
      if (!alive.current) return;
      haptic('success');
      nav.popToRoot();
    } catch (e) {
      setError((e as Error).message);
      if (field.current) void move(field.current).kick({ x: 900 }, 'bouncy');
    } finally {
      setBusy(false);
      setApprove(null);
    }
  };
  const submit = () => {
    const problem = PROBLEM[c.type];
    if (problem) {
      setError(problem);
      if (field.current) void move(field.current).kick({ x: 900 }, 'bouncy');
      return;
    }
    if (c.type === 'words') {
      void import('./WordsScreen.tsx').then((m) => {
        m.bringWords(text);
        nav.push(paths.words);
      }, toastError);
    }
    if (c.type === 'key') void run(() => client.session.importSecret(text));
    if (c.type === 'backup') {
      const { encrypted } = c;
      const tidy = tidyPhrase(password);
      void run(() => client.session.importBackup(encrypted, password).catch((e: unknown) => {
        if (tidy === password) throw e;
        return client.session.importBackup(encrypted, tidy);
      }));
    }
    if (c.type === 'bunker')
      void run(async () => {
        const { connectBunker } = await import('@/nostr/signers/nip46');
        const done = await connectBunker(text, { onauth: setApprove });
        if (alive.current) await addRemote(done);
        else done.signer.close?.();
      });
  };
  const paste = async () => {
    try {
      change(await navigator.clipboard.readText());
    } catch {
      toast('Pasting is blocked here. Press and hold the field instead.');
    }
  };
  const open = async () => {
    const file = await pickFile('.txt,text/plain');
    if (!file) return;
    const content = file.size < 100_000 ? await file.text() : '';
    if (classify(content).type === 'backup') change(content.trim());
    else setError('There is no backup in that file.');
  };
  const isBackup = c.type === 'backup';
  return (
    <Screen title="Sign in">
      <form
        className={css['stack']}
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) submit();
        }}
      >
        <div ref={field} className={css['beside']}>
          <TextField
            label="Account key, backup or signer link"
            placeholder="Paste it here"
            data-autofocus=""
            type={c.type === 'key' ? 'password' : 'text'}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={isBackup ? c.encrypted : text}
            onChange={(e) => change(e.target.value)}
            error={error}
            hint={isBackup ? 'This is an encrypted backup.' : c.type === 'bunker' ? 'This is a signer link. Have your signer open.' : 'It stays on this device.'}
          />
          {!text && (
            <Button look="soft" style={{ marginTop: 26 }} onClick={() => void paste()}>
              Paste
            </Button>
          )}
        </div>
        {isBackup && (
          <TextField label="Password of the backup" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        )}
        {/* The camera opens Safari, which shares nothing with the app on the Home Screen. */}
        {linked && isBackup && platform() === 'ios' && !installed() && (
          <div className={css['card']}>
            <p>Is Yeti on your Home Screen? Copy the backup, then sign in there and paste it.</p>
            <Button look="soft" onClick={() => void copy(c.encrypted, 'Backup copied')}>
              Copy the backup
            </Button>
          </div>
        )}
        <Button wide type="submit" disabled={busy || c.type === 'empty' || (isBackup && !password)}>
          {!busy ? 'Sign in' : isBackup ? 'Opening the backup' : c.type === 'bunker' ? 'Waiting for your signer' : 'Signing in'}
        </Button>
        {busy && c.type !== 'key' && !approve && <Spinner label="Working" />}
        {approve && (
          <div className={css['card']}>
            <p>Your signer wants you to approve this on its page.</p>
            <a href={approve} target="_blank" rel="noopener noreferrer" className={css['plainLink']} style={{ textDecoration: 'underline' }}>
              Open {new URL(approve).host}
            </a>
          </div>
        )}
      </form>
      <Group>
        <Row to={paths.words} start={<Icon name="write" />} title="Type your 24 words" sub="The ones you wrote on paper" />
        <Row start={<Icon name="download" />} title="Open a backup file" sub="The one you saved from Backup" onClick={() => void open()} />
        {hasExtension() && (
          <Row
            start={<Icon name="shield" />}
            title="Use the browser extension"
            sub="It keeps your key and signs for you"
            onClick={() => void run(async () => client.session.addExternal(await (await import('@/nostr/signers/nip07')).openSigner()))}
          />
        )}
        <Row to={paths.signerApp} start={<Icon name="phone" />} title="Use a signer app" sub="For keys that live in another app" />
      </Group>
      {!client.session.pubkey && (
        <p className={css['quiet']} style={{ padding: 22 }}>
          New here? Go back and tap Start. Lost your key? Nobody can recover it, but you can <a href={href(links.home)} onClick={(e) => (e.preventDefault(), nav.back())} style={{ textDecoration: 'underline' }}>start a new account</a>.
        </p>
      )}
    </Screen>
  );
}
