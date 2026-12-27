import { wordlist } from '@scure/bip39/wordlists/english.js';
import { useEffect, useRef, useState } from 'react';
import { nav } from '@/app';
import { client, useProfile } from '@/nostr';
import { Avatar, Button, Footnote, Group, Mascot, Pressable, Row, Screen, TextArea, useScreen } from '@/ui';
import { calm, haptic, move } from '@/ui/motion';
import css from './account.module.css';
import { completions, splitWords, wordProblem } from './words.ts';

/** What was pasted in the field before this screen. Kept in memory only, and handed over once. */
let draft = '';
export const bringWords = (text: string) => (draft = text);

/** Which of these accounts anybody has heard of. */
async function known(people: string[]): Promise<string[]> {
  const found = client.fetch([{ kinds: [0, 3, 10002], authors: people }]).then((r) => people.filter((p) => r.events.some((e) => e.event.pubkey === p)));
  return Promise.race([found, new Promise<string[]>((r) => setTimeout(() => r([]), 5000))]).catch(() => []);
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, calm() ? 0 : ms));
/** One round of digging, and the time to see what he found. */
const DIG = 1200;
const FOUND = 1900;

/** Back in with the words from paper. The yeti digs up what he buried when they were written down. */
export default function WordsScreen() {
  const [text, setText] = useState(() => draft);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState(0);
  const yeti = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (busy) yeti.current?.scrollIntoView({ block: 'nearest', behavior: calm() ? 'instant' : 'smooth' });
  }, [busy]);
  const field = useRef<HTMLDivElement>(null);
  const words = splitWords(text);
  const more = completions(text, wordlist);
  const fail = (e: string) => {
    setError(e);
    setBusy(false);
    setFound(0);
    if (field.current) void move(field.current).kick({ x: 900 }, 'bouncy');
  };
  const enter = async (pubkey: string) => {
    setBusy(true);
    setFound((n) => n + 1);
    haptic('success');
    await wait(FOUND);
    await client.session.importWords(words.join(' '), pubkey);
    draft = '';
    nav.popToRoot();
  };
  const submit = async () => {
    const problem = wordProblem(words, wordlist);
    if (problem) return fail(problem);
    // The keyboard makes room for him.
    (document.activeElement as HTMLElement | null)?.blur();
    setBusy(true);
    setError(null);
    try {
      const [people] = await Promise.all([client.session.readWords(words.join(' ')), wait(DIG)]);
      // 24 words can be read in two ways. Usually only one of them leads to someone.
      const real = people.length > 1 ? await known(people) : people;
      if (real.length === 1) return await enter(real[0]!);
      setBusy(false);
      nav.present(<Which people={people} onPick={(p) => enter(p).catch((e: unknown) => fail((e as Error).message))} />, 'Which one is you?');
    } catch (e) {
      fail((e as Error).message);
    }
  };
  return (
    <Screen title="Your words">
      <form
        className={css['stack']}
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) void submit();
        }}
      >
        <div ref={field}>
          <TextArea
            label="The words from your paper, in order"
            placeholder="First word, second word, …"
            data-autofocus=""
            rows={6}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setError(null);
            }}
            error={error}
            hint={words.length ? `${words.length} of 24` : 'Numbers and commas do not matter. They stay on this device.'}
          />
        </div>
        <div className={css['more']} aria-label="Words that fit">
          {more.map((w) => (
            <Pressable
              key={w}
              className={css['chip']}
              // The keyboard stays up.
              onPointerDown={(e) => e.preventDefault()}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                haptic();
                setText(text.replace(/[a-z]+$/i, `${w} `));
              }}
            >
              {w}
            </Pressable>
          ))}
        </div>
        <Button wide type="submit" disabled={busy || !words.length}>
          {!busy ? 'Sign in' : found ? 'Here you are' : 'Digging up your account'}
        </Button>
        {busy && (
          <div ref={yeti}>
            <Mascot pose="dig" size={190} react={{ pose: 'treasure', n: found }} pokeable={false} />
          </div>
        )}
      </form>
    </Screen>
  );
}

function Which({ people, onPick }: { people: string[]; onPick(pubkey: string): void }) {
  const { close } = useScreen();
  return (
    <Screen title="Which one is you?">
      <Group>
        {people.map((p, i) => (
          <Person
            key={p}
            pubkey={p}
            sub={i ? 'If the words are from another app' : 'If the words are from Yeti'}
            onClick={() => {
              close();
              onPick(p);
            }}
          />
        ))}
      </Group>
      <Footnote>The same words can stand for two accounts, depending on the app that made them. If you pick the wrong one, sign out and try again.</Footnote>
    </Screen>
  );
}
function Person({ pubkey, sub, onClick }: { pubkey: string; sub: string; onClick(): void }) {
  const { name } = useProfile(pubkey);
  return <Row start={<Avatar pubkey={pubkey} size={46} />} title={name} sub={sub} onClick={onClick} />;
}
