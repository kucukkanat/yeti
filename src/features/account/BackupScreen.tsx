import { useEffect, useRef, useState } from 'react';
import { nav } from '@/app';
import { client, npub, useAccount, useProfile, type Account } from '@/nostr';
import { Button, EmptyState, Group, Icon, Mascot, Row, Screen, Spinner, TextField, toast, toastError } from '@/ui';
import { burst, haptic, move } from '@/ui/motion';
import css from './account.module.css';
import { backupFile, backupFileName, passwordProblem } from './backup.ts';
import { copy, Yeti } from './parts.tsx';
import { suggestPhrase } from './phrase.ts';
import { SecretKey } from './SecretKey.tsx';
import { WordsBackup } from './WordsBackup.tsx';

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

/** On paper, as a file or as the bare key. The account counts as backed up only after it was really kept somewhere. */
function Local({ account }: { account: Account }) {
  const { name, named } = useProfile(account.pubkey);
  const [way, setWay] = useState<'words' | 'file' | 'key'>();
  const [encrypted, setEncrypted] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const saved = () => {
    client.session.markBackedUp();
    setDone(true);
  };
  if (done) return <Done way={way!} />;
  return (
    <Screen title="Backup">
      {way === 'words' ? (
        <WordsBackup onDone={saved} />
      ) : way === 'key' ? (
        <SecretKey onSaved={saved} />
      ) : encrypted ? (
        <Save name={named ? name : 'account'} encrypted={encrypted} onSaved={saved} />
      ) : way === 'file' ? (
        <Password account={account} onDone={setEncrypted} />
      ) : (
        <>
          <p className={css['lead']} style={{ padding: '10px 22px 18px' }}>
            {account.backedUp ? 'You have a backup. You can make another one; the old one keeps working.' : 'Your account only exists on this phone. With a backup you can get back in when the phone is lost or replaced.'}
          </p>
          <Group>
            <Row start={<Icon name="write" />} title="24 words on paper" sub="Like a bitcoin wallet: the words are your key" end={<Icon name="forward" size={20} />} onClick={() => setWay('words')} />
            <Row start={<Icon name="download" />} title="An encrypted file" sub="Opened with a password you choose" end={<Icon name="forward" size={20} />} onClick={() => setWay('file')} />
            <Row start={<Icon name="key" />} title="Copy the private key" sub="For a password manager or another nostr app" end={<Icon name="forward" size={20} />} onClick={() => setWay('key')} />
          </Group>
        </>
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
      <p className={css['lead']}>Choose a password for the file. Without it nobody can open it, and neither can you.</p>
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
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (card.current) void move(card.current).set({ y: 40, opacity: 0 }).to({ y: 0, opacity: 1 }, { spring: 'heavy' });
  }, []);
  const save = async () => {
    const file = new File([backupFile(name, encrypted)], backupFileName(name), { type: 'text/plain' });
    // The share sheet is how a phone app reaches Files, a password manager or another device.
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
    toast('Saved to your downloads');
    setKept(true);
  };
  return (
    <div ref={card} className={css['stack']}>
      <p className={css['lead']}>Your backup is ready. Keep it somewhere that is not only this phone: a cloud drive, a password manager or an email to yourself.</p>
      <p className={css['quiet']}>It is encrypted. Without your password it is useless to anyone who finds it.</p>
      <Button wide look={kept ? 'soft' : 'primary'} onClick={() => void save()}>
        <Icon name="download" size={22} />
        Save the file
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

const BACK = {
  words: 'To get back in you need the words, and nothing else. Keep them safe.',
  file: 'To get back in you need the backup and its password. Keep them apart.',
  key: 'To get back in you need the key, and nothing else. Keep it safe.',
};
function Done({ way }: { way: 'words' | 'file' | 'key' }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (r && way !== 'words') burst(r.left + r.width / 2, r.top + 120, ['#FFC53D', '#8CE0BC', '#9AD4FF', '#FF9F7D'], 22);
  }, [way]);
  return (
    <Screen title="Backup">
      <div ref={ref} className={`${css['stack']} ${css['center']}`}>
        {/* The words are a treasure: he buries it and tells nobody. */}
        {way === 'words' ? <Mascot pose="bury" size={210} pokeable={false} /> : <Yeti pose="happy" size={190} />}
        <h2 className={css['big']}>You are backed up</h2>
        <p className={css['lead']}>{BACK[way]}</p>
        <Button wide onClick={() => nav.back()}>
          Done
        </Button>
      </div>
    </Screen>
  );
}
