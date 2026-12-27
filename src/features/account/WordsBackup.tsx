import { useLayoutEffect, useRef, useState } from 'react';
import { client } from '@/nostr';
import { Button, Icon, Mascot, Pressable, toastError, type MascotPose } from '@/ui';
import { calm, haptic, move } from '@/ui/motion';
import css from './account.module.css';
import { copy, Foot, HoldButton } from './parts.tsx';
import { quiz } from './words.ts';

/** The key as 24 words to write down. It counts as a backup once a few of them have been found again on the paper. */
export function WordsBackup({ onDone }: { onDone(): void }) {
  const [words, setWords] = useState<string[]>();
  const [unlocked, setUnlocked] = useState(false);
  const [asked, setAsked] = useState<ReturnType<typeof quiz>>();
  const progress = useRef(0);
  const yeti = useRef<HTMLDivElement>(null);
  const chest = useRef<{ x: number; y: number }>(undefined);
  const show = async () => {
    const w = await client.session.exportWords();
    const r = yeti.current?.getBoundingClientRect();
    // Where the open chest is in the picture.
    chest.current = r && { x: r.left + r.width / 2, y: r.top + r.height * 0.78 };
    setWords(w.split(' '));
  };
  if (!words)
    return (
      <>
        <div className={css['stack']}>
          <h2 className={css['big']}>Your key in 24 words</h2>
          <p className={css['lead']}>Write them on paper, in order. With them you get your account back on any phone, without a file or a password.</p>
          <p className={css['quiet']}>Whoever finds the paper is you, for good. Keep it where you keep money. No photo and no screenshot: those end up in the cloud.</p>
        </div>
        {/* He digs out the treasure while the button is held, and lets it sink back when it is not. */}
        <div ref={yeti}>
          <Mascot pose="chest" size={170} held={progress} pokeable={false} />
        </div>
        <Foot>
          <HoldButton again="Press again to show them" progress={progress} onDone={() => void show().catch(toastError)}>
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
        <Words words={words} from={chest} />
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

/** They fly out of the chest, once, and settle in their places. */
function Words({ words, from }: { words: string[]; from: React.RefObject<{ x: number; y: number } | undefined> }) {
  const list = useRef<HTMLOListElement>(null);
  useLayoutEffect(() => {
    const at = from.current;
    from.current = undefined;
    if (!at || calm()) return;
    const all = [...(list.current?.children ?? [])] as HTMLElement[];
    all
      .map((el) => el.getBoundingClientRect())
      .forEach((r, i) => {
        void move(all[i]!)
          .set({ x: at.x - r.left - r.width / 2, y: at.y - r.top - r.height / 2, scale: 0.15, rotate: i % 2 ? 24 : -24, opacity: 0 })
          .to({ x: 0, y: 0, scale: 1, rotate: 0, opacity: 1 }, { spring: 'heavy', delay: i * 22 });
      });
  }, [from]);
  return (
    <ol ref={list} className={css['words']} aria-label="Your 24 words">
      {words.map((w, i) => (
        <li key={i}>{w}</li>
      ))}
    </ol>
  );
}

function Quiz({ questions, words, onDone, onBack }: { questions: ReturnType<typeof quiz>; words: string[]; onDone(): void; onBack(): void }) {
  const [n, setN] = useState(0);
  const [wrong, setWrong] = useState(false);
  const [mark, setMark] = useState<{ pose: MascotPose; n: number }>({ pose: 'quiz', n: 0 });
  const over = useRef(false);
  const { at, options } = questions[n]!;
  const choose = (w: string, el: HTMLElement) => {
    if (over.current) return;
    const ok = w === words[at];
    setMark((m) => ({ pose: ok ? 'right' : 'wrong', n: m.n + 1 }));
    if (!ok) {
      setWrong(true);
      void move(el).kick({ x: 900 }, 'bouncy');
      return;
    }
    haptic('success');
    setWrong(false);
    if (n + 1 < questions.length) return setN(n + 1);
    // Time to see the last tick.
    over.current = true;
    setTimeout(onDone, calm() ? 0 : 1100);
  };
  return (
    <>
      <div className={css['stack']}>
        <Mascot pose="quiz" size={130} react={mark} pokeable={false} />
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
        <p role="alert" className={css['quiet']} style={{ minHeight: '1.4em' }}>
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
