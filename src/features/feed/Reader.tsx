import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { calm, Mascot, move, type MascotPose } from '@/ui';
import { openBook } from './pages';
import css from './reader.module.css';

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** If his clips cannot be had, the notes do not wait for him any longer than this. */
const PATIENCE = 2800;
/** From the moment that tells the story to the moment he leaves. */
const AFTER = { found: 800, toss: 720 };

export interface Story {
  yeti: RefObject<HTMLDivElement | null>;
  pulled: RefObject<number | undefined>;
  reaction: { pose: MascotPose; n: number };
  words: string | undefined;
  onCue(): void;
}

/**
 * The yeti looks for new notes in his book. The finger makes him take it out, he reads while the servers are asked, and
 * `tell` ends it: notes fall out as pages, or the book goes over his shoulder. `reveal` lets the new notes into the list.
 */
export function useReader(reveal: () => void) {
  const yeti = useRef<HTMLDivElement>(null);
  const pulled = useRef<number | undefined>(undefined);
  const [reaction, setReaction] = useState<Story['reaction']>({ pose: 'idle', n: 0 });
  const [words, setWords] = useState<string>();
  const cue = useRef<(() => void) | undefined>(undefined);
  const show = useRef(reveal);
  useEffect(() => {
    show.current = reveal;
  });
  // Whoever leaves in the middle still gets the notes.
  useEffect(() => () => show.current(), []);

  const tell = useCallback(async (n: number) => {
    const pose = n ? 'found' : 'toss';
    if (!calm()) {
      const told = new Promise<void>((r) => (cue.current = r));
      setReaction((r) => ({ pose, n: r.n + 1 }));
      await Promise.race([told, wait(PATIENCE)]);
      cue.current = undefined;
      const r = yeti.current?.getBoundingClientRect();
      if (n && r) openBook(r.left + r.width / 2, r.top + r.height * 0.52);
    }
    show.current();
    setWords(n ? `${n} new` : 'Nothing new yet');
    await wait(AFTER[pose]);
  }, []);
  const onCue = useCallback(() => cue.current?.(), []);
  const clear = useCallback(() => setWords(undefined), []);
  const story: Story = useMemo(() => ({ yeti, pulled, reaction, words, onCue }), [reaction, words, onCue]);
  return { story, pulled, tell, clear };
}

export function Reader({ story: { yeti, pulled, reaction, words, onCue }, size }: { story: Story; size: number }) {
  const text = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (words && text.current) void move(text.current).set({ x: -18, scale: 0.7, opacity: 0 }).to({ x: 0, scale: 1, opacity: 1 }, { spring: 'bouncy' });
  }, [words]);
  return (
    <div className={css['reader']}>
      <div ref={yeti} className={css['yeti']}>
        <Mascot size={size} pull={pulled} react={reaction} onCue={onCue} pokeable={false} />
      </div>
      <span role="status" className={css['words']}>
        <span ref={text}>{words}</span>
      </span>
    </div>
  );
}
