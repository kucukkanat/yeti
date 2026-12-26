import { useEffect, useRef, useState } from 'react';
import { nav } from '@/app';
import { client, npub, useAccount, useProfile, type Account } from '@/nostr';
import { Button, EmptyState, Icon, Screen, Spinner, TextField, toast, toastError } from '@/ui';
import { burst, haptic, move } from '@/ui/motion';
import css from './account.module.css';
import { backupFile, backupFileName, passwordProblem } from './backup.ts';
import { copy, Yeti } from './parts.tsx';
import { suggestPhrase } from './phrase.ts';

export default function BackupScreen() {
  const account = useAccount();
  if (!account) return null;
  if (account.kind !== 'local')
    return (
      <Screen title="Backup">
        <EmptyState pose="idle" title="Nothing to back up here">
          {account.kind === 'nip07' ? 'Your browser extension keeps the key of this account.' : 'Your signer keeps the key of this account.'} Make the backup there.
        </EmptyState>
      </Screen>
    );
  return <Local account={account} />;
}

/** Password, then the file, then a tick. The account counts as backed up only after it was really saved somewhere. */
function Local({ account }: { account: Account }) {
  const { name, named } = useProfile(account.pubkey);
  const label = named ? name : 'account';
  const [encrypted, setEncrypted] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  if (done) return <Done />;
  return (
    <Screen title="Backup">
      {encrypted ? (
        <Save
          name={label}
          encrypted={encrypted}
          onSaved={() => {
            client.session.markBackedUp();
            setDone(true);
          }}
        />
      ) : (
        <Password account={account} onDone={setEncrypted} />
      )}
    </Screen>
  );
}

function Password({ account, onDone }: { account: Account; onDone(encrypted: string): void }) {
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [phrase, setPhrase] = useState('');
  const [show, setShow] = useState(false);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const problem = tried ? passwordProblem(password, repeat) : {};
  const submit = async () => {
    setTried(true);
    const p = passwordProblem(password, repeat);
    if (p.password || p.repeat) return;
    setBusy(true);
    try {
      onDone(await client.session.exportBackup(password));
    } catch (e) {
      toastError(e);
      setBusy(false);
    }
  };
  return (
    <form
      className={css['stack']}
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) void submit();
      }}
    >
      <p className={css['lead']}>
        {account.backedUp ? 'You have a backup. You can make another one with a new password; the old one keeps working.' : 'Your account only exists on this phone. With a backup you can get back in when the phone is lost or replaced.'}
      </p>
      {/* Lets password managers file it under the right account. */}
      <input type="text" autoComplete="username" value={npub(account.pubkey)} readOnly hidden />
      <TextField label="Choose a password" type={show ? 'text' : 'password'} autoComplete="new-password" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={password} onChange={(e) => setPassword(e.target.value)} error={problem.password ?? null} hint="A sentence you can picture is easy to remember. Nobody can reset it, not even us." />
      <TextField label="Type it again" type={show ? 'text' : 'password'} autoComplete="new-password" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={repeat} onChange={(e) => setRepeat(e.target.value)} error={problem.repeat ?? null} />
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <Button look="soft" onClick={() => setShow(!show)} aria-pressed={show}>
          <Icon name="eye" size={20} />
          {show ? 'Hide' : 'Show'}
        </Button>
        <Button
          look="soft"
          onClick={() => {
            const s = suggestPhrase();
            setPhrase(s);
            setPassword(s);
            setRepeat(s);
            setShow(true);
            haptic();
          }}
        >
          {phrase ? 'Another phrase' : 'Suggest a phrase'}
        </Button>
      </div>
      {phrase && password === phrase && (
        <div className={css['card']} aria-live="polite">
          <p className={css['phrase']}>{phrase}</p>
          <p className={css['quiet']}>Picture it. All seven words count, and “and” too.</p>
        </div>
      )}
      <Button wide type="submit" disabled={busy || !password}>
        {busy ? 'Encrypting' : 'Make backup'}
      </Button>
      {busy && <Spinner label="Encrypting your account" />}
    </form>
  );
}

function Save({ name, encrypted, onSaved }: { name: string; encrypted: string; onSaved(): void }) {
  const [kept, setKept] = useState(false);
  // Drawn ahead of time: phones open the share sheet only straight from the tap.
  const [paper, setPaper] = useState<File>();
  useEffect(() => {
    let on = true;
    void import('./paper.ts')
      .then((m) => m.paperBackup(name, encrypted))
      .then((b) => on && setPaper(new File([b], backupFileName(name, 'pdf'), { type: b.type })), toastError);
    return () => void (on = false);
  }, [name, encrypted]);
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (card.current) void move(card.current).set({ y: 40, opacity: 0 }).to({ y: 0, opacity: 1 }, { spring: 'heavy' });
  }, []);
  const save = async (file: File) => {
    // The share sheet is how a phone app reaches Files, a password manager, another device or a printer.
    if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: file.name });
        setKept(true);
        return;
      } catch (e) {
        if ((e as Error).name === 'AbortError') return;
      }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = file.name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    toast(file === paper ? 'Saved to your downloads. Print it from there.' : 'Saved to your downloads');
    setKept(true);
  };
  return (
    <div ref={card} className={css['stack']}>
      <p className={css['lead']}>Your backup is ready. Keep it somewhere that is not only this phone: a cloud drive, a password manager, or on paper in a drawer.</p>
      <p className={css['quiet']}>It is encrypted. Without your password it is useless to anyone who finds it.</p>
      <Button wide look={kept ? 'soft' : 'primary'} onClick={() => void save(new File([backupFile(name, encrypted)], backupFileName(name), { type: 'text/plain' }))}>
        <Icon name="download" size={22} />
        Save the file
      </Button>
      <Button wide look="soft" disabled={!paper} onClick={() => paper && void save(paper)}>
        <Icon name="article" size={22} />
        Print on paper
      </Button>
      <Button look="soft" onClick={() => void copy(encrypted, 'Backup copied').then((ok) => ok && setKept(true))}>
        <Icon name="copy" size={20} />
        Copy as text
      </Button>
      <Button
        wide
        look={kept ? 'primary' : 'soft'}
        disabled={!kept}
        onClick={() => {
          haptic('success');
          onSaved();
        }}
      >
        It is stored safely
      </Button>
    </div>
  );
}

function Done() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (r) burst(r.left + r.width / 2, r.top + 120, ['#FFC53D', '#8CE0BC', '#9AD4FF', '#FF9F7D'], 22);
  }, []);
  return (
    <Screen title="Backup">
      <div ref={ref} className={`${css['stack']} ${css['center']}`}>
        <Yeti pose="happy" size={190} />
        <h2 className={css['big']}>You are backed up</h2>
        <p className={css['lead']}>To get back in you need the backup and its password. Keep them apart.</p>
        <Button wide onClick={() => nav.back()}>
          Done
        </Button>
      </div>
    </Screen>
  );
}
