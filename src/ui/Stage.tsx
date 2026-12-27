import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Avatar } from './Avatar.tsx';
import { Pressable } from './controls.tsx';
import { drawn, Mascot, ready } from './Mascot.tsx';
import { calm } from './motion/spring.ts';
import { move } from './motion/move.ts';
import { Name } from './RichText.tsx';
import { useNavigate } from './screen-context.ts';
import type { Playing, SceneId } from './stage.ts';
import css from './Stage.module.css';

export { ready };

/** How wide he is on the screen. */
const SIZE: Record<SceneId, number> = { plane: 150, crash: 140, power: 140, eat: 140, mute: 140, carpet: 190, night: 130, post: 170 };
/** Milliseconds with words next to him: long enough to read, and not in the way for longer. */
const STAY: Partial<Record<SceneId, number>> = { carpet: 6500, night: 9000, post: 6000 };
/** If a clip never gets to its end, he goes anyway. */
const PATIENCE = 7000;
/** When the golem starts to give way after the first push, and how long he takes to roll out of the picture. */
const GIVES = 625;
const ROLLS = 1400;

export function Stage({ scene, onDone }: { scene: Playing; onDone(): void }) {
  const { id, who, words, to } = scene;
  const box = useRef<HTMLDivElement>(null);
  const him = useRef<HTMLDivElement>(null);
  const golem = useRef<HTMLDivElement>(null);
  const [ended, setEnded] = useState(false);
  const leaving = useRef(false);
  const go = useNavigate();
  const news = !!(words || who);
  const leave = useCallback(() => {
    if (leaving.current) return;
    leaving.current = true;
    if (!him.current || calm()) return onDone();
    const card = box.current?.querySelector<HTMLElement>('[data-words]');
    if (card) void move(card).to({ y: 30, opacity: 0 });
    void Promise.race([move(him.current).to({ y: 230 }, { spring: 'snappy' }), new Promise((r) => setTimeout(r, 700))]).then(onDone);
  }, [onDone]);

  useLayoutEffect(() => {
    // He climbs up from behind whatever is below him. The penguin's clip brings him in by itself.
    if (him.current && id !== 'post') void move(him.current).set({ y: 220 }).to({ y: 0 }, { spring: 'bouncy' });
    const card = box.current?.querySelector<HTMLElement>('[data-words]');
    if (card) void move(card).set({ y: 40, scale: 0.8, opacity: 0 }).to({ y: 0, scale: 1, opacity: 1 }, { spring: 'bouncy', delay: id === 'post' ? 500 : 250 });
  }, [id]);
  useEffect(() => {
    if (id !== 'mute' || !golem.current) return;
    const el = golem.current;
    const roll = el.animate([{ transform: 'none' }, { transform: `translateX(${innerWidth}px)` }], { delay: GIVES, duration: ROLLS, easing: 'cubic-bezier(.45,.05,.75,.65)', fill: 'forwards' });
    return () => roll.cancel();
  }, [id]);
  useEffect(() => {
    const t = setTimeout(leave, news ? STAY[id] ?? 5000 : ended ? 350 : PATIENCE);
    return () => clearTimeout(t);
  }, [leave, news, id, ended]);

  const size = SIZE[id];
  const pose = id === 'mute' ? 'push' : id;
  return (
    <div ref={box} className={css['host']} data-scene={id} data-news={news ? '' : undefined}>
      <div className={css['row']}>
        {drawn(pose) && (
          <div className={css['cut']}>
            <div ref={him} className={css['him']}>
              <Mascot pose={pose} size={size} pokeable={false} onEnd={() => setEnded(true)} />
            </div>
          </div>
        )}
        {id === 'mute' && (
          <div ref={golem} className={css['golem']}>
            <Mascot pose="topple" size={190} pokeable={false} />
          </div>
        )}
        {news && (
          <div role="status">
          <Pressable
            className={css['words']}
            data-words=""
            onClick={() => {
              if (to) go(to);
              leave();
            }}
          >
            {who && <Avatar pubkey={who} size={34} />}
            <span>
              {who && <b><Name pubkey={who} /></b>}
              {words && <span>{words}</span>}
            </span>
          </Pressable>
          </div>
        )}
      </div>
    </div>
  );
}
