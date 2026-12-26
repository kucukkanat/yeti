import { useEffect, useRef, type RefObject } from 'react';
import { CLIPS, FRAME, type Clip } from './mascot-clips.ts';
import css from './Mascot.module.css';

export type MascotPose = 'idle' | 'wave' | 'search' | 'sleep' | 'shrug' | 'carry' | 'happy' | 'startled';

/** What he does when a pose is asked for. One-off clips start and end standing still, so they always flow into idle. */
const DOES: Record<MascotPose, Clip> = { idle: 'idle', wave: 'thumbsup', search: 'puzzled', sleep: 'sleep', shrug: 'puzzled', carry: 'thumbsup', happy: 'celebrate', startled: 'startled' };
/** The frame that tells the story by itself, shown when motion is calm. */
const STILL: Partial<Record<Clip, number>> = { thumbsup: 24, puzzled: 57, celebrate: 18, startled: 7, sleep: 0, idle: 0 };

const sheets = new Map<Clip, Promise<HTMLImageElement>>();
function sheet(clip: Clip): Promise<HTMLImageElement> {
  let s = sheets.get(clip);
  if (!s) {
    const img = new Image();
    img.src = `${import.meta.env.BASE_URL}mascot/${clip}.webp`;
    s = img.decode().then(() => img);
    s.catch(() => sheets.delete(clip));
    sheets.set(clip, s);
  }
  return s;
}
/** The clip itself when it has been drawn, otherwise idle. */
const has = (c: Clip): Clip => (CLIPS[c] ? c : 'idle');
const info = (c: Clip) => CLIPS[c] ?? CLIPS.idle;
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset['motion'] === 'calm';

interface Props {
  pose?: MascotPose;
  size?: number;
  /** Holds 0 to 1 while a list is pulled: he stretches under the finger, without renders. Wins over the pose while set. */
  pull?: RefObject<number | undefined>;
  /** Let people poke him. */
  pokeable?: boolean;
}

/** The yeti. He never speaks: put words next to him, not in his mouth. Decorative, so hidden from screen readers. */
export function Mascot({ pose = 'idle', size = 160, pull, pokeable = true }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const play = useRef<(clip: Clip) => void>(() => {});
  const pokes = useRef<number[]>([]);
  const h = Math.round((size * FRAME.h) / FRAME.w);

  useEffect(() => {
    const el = canvas.current!;
    const g = el.getContext('2d')!;
    let clip: Clip = has(DOES[pose]);
    let img: HTMLImageElement | undefined;
    let before: { img: HTMLImageElement; clip: Clip; frame: number; at: number } | undefined;
    let began = 0;
    let shown = -1;
    let raf = 0;
    let seen = false;
    let gone = false;

    const cell = (i: HTMLImageElement, c: Clip, f: number) => {
      const { cols } = info(c);
      g.drawImage(i, (f % cols) * FRAME.w, Math.floor(f / cols) * FRAME.h, FRAME.w, FRAME.h, 0, 0, el.width, el.height);
    };
    const draw = (f: number, now: number) => {
      if (!img) return;
      const mix = before ? Math.min(1, (now - before.at) / 140) : 1;
      if (f === shown && mix === 1 && !before) return;
      shown = f;
      g.clearRect(0, 0, el.width, el.height);
      el.dataset['on'] = '';
      if (before && mix < 1) cell(before.img, before.clip, before.frame);
      g.globalAlpha = mix;
      cell(img, clip, f);
      g.globalAlpha = 1;
      if (mix === 1) before = undefined;
    };
    const start = (wanted: Clip) => {
      const next = has(wanted);
      void sheet(next).then(
        (i) => {
          if (gone) return;
          if (img && shown >= 0) before = { img, clip, frame: shown, at: performance.now() };
          img = i;
          clip = next;
          began = performance.now();
          shown = -1;
          wake();
        },
        () => {},
      );
    };
    const tick = (now: number) => {
      raf = 0;
      const p = pull?.current;
      if (p !== undefined && CLIPS.pull) {
        if (clip !== 'pull') { if (!waiting) { waiting = true; start('pull'); } }
        else { waiting = false; draw(Math.round(Math.min(1, Math.max(0, p)) * (info('pull').frames - 1)), now); }
      } else if (clip === 'pull') start('idle');
      else {
        const { frames, loop } = info(clip);
        const f = Math.floor(((now - began) / 1000) * FRAME.fps);
        if (calm()) { draw(STILL[clip] ?? 0, now); if (!before) return; }
        else if (loop) draw(f % frames, now);
        else if (f < frames) draw(f, now);
        else if (!waiting) { waiting = true; start('idle'); }
      }
      if (clip === 'idle' || clip === 'sleep') waiting = false;
      wake();
    };
    let waiting = false;
    const wake = () => { if (!raf && seen && !gone && !document.hidden) raf = requestAnimationFrame(tick); };
    play.current = (c) => { waiting = false; start(c); };
    // The sheets are large, so nothing is fetched before he comes into view. In the feed he waits above the first note.
    let idle = 0;
    const io = new IntersectionObserver(([e]) => {
      // Touching the edge from outside counts as intersecting, hence the ratio.
      seen = (e?.intersectionRatio ?? 0) > 0;
      if (seen && !idle) {
        if (!img) start(clip);
        // Ready for the next moment, once the current one is on screen.
        idle = window.setTimeout(() => { void sheet('idle').catch(() => {}); }, 400);
      }
      wake();
    }, { threshold: [0, 0.02] });
    io.observe(el);
    document.addEventListener('visibilitychange', wake);
    return () => { gone = true; cancelAnimationFrame(raf); clearTimeout(idle); io.disconnect(); document.removeEventListener('visibilitychange', wake); };
  }, [pose, pull]);

  const poke = () => {
    if (calm()) return;
    const now = Date.now();
    pokes.current = [...pokes.current.filter((t) => now - t < 2500), now];
    if (pokes.current.length >= 3) { pokes.current = []; play.current('celebrate'); }
    else play.current('startled');
  };
  const dpr = Math.min(3, typeof devicePixelRatio === 'number' ? devicePixelRatio : 2);
  const w = Math.min(FRAME.w, Math.round(size * dpr));
  return (
    <span className={css['yeti']} data-pose={pose} aria-hidden="true" style={{ width: size, height: h, backgroundImage: `url(${import.meta.env.BASE_URL}mascot/still.webp)` }} onPointerDown={pokeable ? poke : undefined}>
      <canvas ref={canvas} width={w} height={Math.round((w * FRAME.h) / FRAME.w)} />
    </span>
  );
}
