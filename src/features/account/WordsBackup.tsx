import { useState } from 'react';
import { client } from '@/nostr';
import { Button, Icon, Pressable, toastError } from '@/ui';
import { haptic, move } from '@/ui/motion';
import css from './account.module.css';
import { copy, Foot, HoldButton } from './parts.tsx';
import { quiz } from './words.ts';

/** The key as 24 words to write down. It counts as a backup once a few of them have been found again on the paper. */
export function WordsBackup({ onDone }: { onDone(): void }) {
  const [words, setWords] = useState<string[]>();
  const [unlocked, setUnlocked] = useState(false);
  const [asked, setAsked] = useState<ReturnType<typeof quiz>>();
  if (!words)
    return (
      <>
        <div className={css['stack']}>
          <h2 className={css['big']}>Your key in 24 words</h2>
          <p className={css['lead']}>Write them on paper, in order. With them you get your account back on any phone, without a file or a password.</p>
          <p className={css['quiet']}>Whoever finds the paper is you, for good. Keep it where you keep money. No photo and no screenshot: those end up in the cloud.</p>
        </div>
        <Foot>
          <HoldButton again="Press again to show them" onDone={() => void client.session.exportWords().then((w) => setWords(w.split(' ')), toastError)}>
            Hold to show the words
          </HoldButton>
        </Foot>
      </>
    );
  if (asked) return <Quiz questions={asked} words={words} onDone={onDone} onBack={() => setAsked(undefined)} />;
  return (
    <>
      <div className={css['stack']}>
        <p className={css['lead']}>Write down all 24, with their numbers.</p>
        <ol className={css['words']} aria-label="Your 24 words">
          {words.map((w, i) => (
            <li key={i}>{w}</li>
          ))}
        </ol>
      </div>
      <Foot>
        <Button
          wide
          onClick={() => {
            haptic();
            setAsked(quiz(words));
          }}
        >
          I wrote them down
        </Button>
        {unlocked ? (
          <>
            <p className={css['quiet']}>Other apps can read what you copy. Paste it into a password manager, then copy something else.</p>
            <Button wide look="soft" onClick={() => void copy(words.join(' '), 'Words copied')}>
              <Icon name="copy" size={20} />
              Copy the words
            </Button>
          </>
        ) : (
          <HoldButton again="Press again to unlock copying" onDone={() => setUnlocked(true)}>
            Hold to unlock copying
          </HoldButton>
        )}
      </Foot>
    </>
  );
}

function Quiz({ questions, words, onDone, onBack }: { questions: ReturnType<typeof quiz>; words: string[]; onDone(): void; onBack(): void }) {
  const [n, setN] = useState(0);
  const [wrong, setWrong] = useState(false);
  const { at, options } = questions[n]!;
  const choose = (w: string, el: HTMLElement) => {
    if (w !== words[at]) {
      setWrong(true);
      void move(el).kick({ x: 900 }, 'bouncy');
      return;
    }
    haptic('success');
    setWrong(false);
    if (n + 1 < questions.length) setN(n + 1);
    else onDone();
  };
  return (
    <>
      <div className={css['stack']}>
        <p className={css['quiet']}>
          {n + 1} of {questions.length}
        </p>
        <h2 className={css['big']}>Which is word {at + 1}?</h2>
        <p className={css['lead']}>Look at your paper.</p>
        <div key={at} className={css['options']}>
          {options.map((w) => (
            <Pressable key={w} className={css['option']} onClick={(e) => choose(w, e.currentTarget)}>
              {w}
            </Pressable>
          ))}
        </div>
        <p role="alert" className={css['quiet']}>
          {wrong && 'That is another word. Is the paper right?'}
        </p>
      </div>
      <Foot>
        <Button look="plain" style={{ minHeight: 48 }} onClick={onBack}>
          Show the words again
        </Button>
      </Foot>
    </>
  );
}
