import { useEffect, useState } from 'react';
import { languageName, translate } from '../../lib/translate.ts';
import type { ReportReason } from '../../nostr/actions.ts';
import { useNoteStats, useProfile } from '../../nostr/hooks.ts';
import { client } from '../../nostr/instance.ts';
import { isEmoji } from '../../nostr/reactions.ts';
import type { NostrEvent } from '../../nostr/types.ts';
import { Button, Pressable, TextField } from '../controls.tsx';
import { Footnote, Group, Row, Spinner } from '../List.tsx';
import { haptic } from '../motion/index.ts';
import { Screen } from '../Screen.tsx';
import { useScreen } from '../screen-context.ts';
import { play } from '../stage.ts';
import { toast, toastError } from '../Toast.tsx';
import css from './sheets.module.css';

const COMMON = ['😂', '🔥', '👍', '🙏', '👀', '🤙', '💜', '😮', '😢', '🎉', '🤔', '💯', '👏', '🫡', '🚀'];

/** Picks an emoji to react with, in place of a heart. */
export function ReactSheet({ note }: { note: NostrEvent }) {
  const { close } = useScreen();
  const { mine } = useNoteStats(note.id);
  const [error, setError] = useState<string | null>(null);
  const react = (emoji: string) => {
    haptic('success');
    (emoji === mine?.text ? client.actions.setLiked(note, false) : client.actions.react(note, emoji)).catch(toastError);
    close();
  };
  return (
    <Screen title="React">
      <div className={css['emoji']}>
        {COMMON.map((e) => (
          <Pressable key={e} aria-label={e} aria-pressed={mine?.text === e} onClick={() => react(e)}>
            {e}
          </Pressable>
        ))}
      </div>
      <div className={css['pad']}>
        <TextField
          label="Another emoji"
          placeholder="Type one"
          error={error}
          value=""
          onChange={(e) => {
            const v = e.target.value.trim();
            if (isEmoji(v)) react(v);
            else setError(v ? 'One emoji, please.' : null);
          }}
        />
      </div>
    </Screen>
  );
}

const REASONS: [ReportReason, string][] = [
  ['spam', 'Spam'],
  ['impersonation', 'Pretends to be someone else'],
  ['nudity', 'Nudity or sexual content'],
  ['profanity', 'Hate or insults'],
  ['illegal', 'Against the law'],
  ['malware', 'Harmful link or software'],
  ['other', 'Something else'],
];

/** Reports a person, or one of their notes (NIP-56). */
export function ReportSheet({ pubkey, note }: { pubkey: string; note?: NostrEvent }) {
  const { close } = useScreen();
  const { name } = useProfile(pubkey);
  const [reason, setReason] = useState<ReportReason>();
  const [words, setWords] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (!reason) return;
    setBusy(true);
    try {
      await client.actions.report({ pubkey, ...(note ? { note } : {}) }, reason, words);
      close();
      const muted = client.actions.isMuted(pubkey);
      toast('Report sent', muted ? {} : { ms: 6000, action: { label: `Mute ${name}`, run: () => void client.actions.setMuted(pubkey, true).then(() => (toast(`You will not see ${name} any more`), void play({ id: 'mute' })), toastError) } });
    } catch (e) {
      toastError(e);
      setBusy(false);
    }
  };
  if (!reason)
    return (
      <Screen title={note ? 'Report this note' : `Report ${name}`}>
        <Group>
          {REASONS.map(([value, label]) => (
            <Row key={value} title={label} onClick={() => setReason(value)} />
          ))}
        </Group>
        <Footnote>Reports are public and carry your name. Servers decide what they do with them.</Footnote>
      </Screen>
    );
  return (
    <Screen title={REASONS.find(([v]) => v === reason)![1]}>
      <div className={css['pad']} style={{ display: 'grid', gap: 14 }}>
        <TextField label="Anything to add?" placeholder="Optional, everyone can read it" maxLength={300} value={words} onChange={(e) => setWords(e.target.value)} />
        <Button wide disabled={busy} onClick={() => void send()}>
          Send report
        </Button>
        <Button look="plain" disabled={busy} onClick={() => setReason(undefined)}>
          Choose another reason
        </Button>
      </div>
    </Screen>
  );
}

/** The words of a note in the reader's language, by the browser's own translator. */
export function TranslateSheet({ text }: { text: string }) {
  const [state, setState] = useState<{ text?: string; from?: string; error?: string; share?: number }>({});
  useEffect(() => {
    let live = true;
    translate(text, (share) => live && setState((s) => (s.text ? s : { share }))).then(
      (r) => live && setState(r),
      (e: unknown) => live && setState({ error: e instanceof Error && e.name === 'Error' ? e.message : 'The translation did not work. Try again.' }),
    );
    return () => {
      live = false;
    };
  }, [text]);
  return (
    <Screen title={state.from ? `From ${languageName(state.from)}` : 'Translation'}>
      {state.text !== undefined ? (
        <>
          <p className={css['words']} dir="auto">
            {state.text}
          </p>
          <Footnote>Translated on your device.</Footnote>
        </>
      ) : state.error ? (
        <p className={css['words']}>{state.error}</p>
      ) : (
        <>
          <Spinner label="Translating" />
          {state.share !== undefined && state.share < 1 && <Footnote>Getting the language, {Math.round(state.share * 100)}%</Footnote>}
        </>
      )}
    </Screen>
  );
}
