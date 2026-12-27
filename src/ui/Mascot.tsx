import { useEffect, useRef, type RefObject } from 'react';
import { useAccount } from '../nostr/hooks.ts';
import { authorColor } from './colors.ts';
import { casting, dye, GOLD, little, outfit, rgb, tinted, type Look } from './look.ts';
import { CLIPS, FRAME, type Clip } from './mascot-clips.ts';
import css from './Mascot.module.css';
import { haptic } from './motion/haptic.ts';
import { calm } from './motion/spring.ts';
import { usePrefs } from './prefs.ts';
import { play as scene } from './stage.ts';

export type MascotPose = 'idle' | 'wave' | 'search' | 'sleep' | 'shrug' | 'carry' | 'happy' | 'startled' | 'found' | 'toss' | 'chest' | 'bury' | 'quiz' | 'right' | 'wrong' | 'dig' | 'treasure' | 'steps' | 'plane' | 'crash' | 'cable' | 'power' | 'paint' | 'night' | 'carpet' | 'eat' | 'push' | 'post' | 'nomail' | 'grump' | 'topple';

/** What he does when a pose is asked for. One-off clips start and end standing still, so they always flow into idle. */
const DOES: Record<MascotPose, Clip> = { idle: 'idle', wave: 'thumbsup', search: 'puzzled', sleep: 'sleep', shrug: 'puzzled', carry: 'thumbsup', happy: 'celebrate', startled: 'startled', found: 'found', toss: 'toss', chest: 'chest', bury: 'bury', quiz: 'quiz', right: 'right', wrong: 'wrong', dig: 'dig', treasure: 'treasure', steps: 'babysteps', plane: 'plane', crash: 'crash', cable: 'cable', power: 'power', paint: 'paint', night: 'night', carpet: 'carpet', eat: 'eat', push: 'push', post: 'post', nomail: 'nomail', grump: 'grump', topple: 'topple' };
/** The penguin and the golem. They never turn into a yeti, and do not play when poked. */
const OTHERS: readonly Clip[] = ['post', 'nomail', 'grump', 'topple'];
/** The frame that tells the story by itself, shown when motion is calm. */
const STILL: Partial<Record<Clip, number>> = { thumbsup: 24, puzzled: 57, celebrate: 18, startled: 7, sleep: 0, idle: 0, book: 39, chest: 31, bury: 75, quiz: 0, right: 20, wrong: 26, dig: 4, treasure: 32, carpet: 50, night: 0, plane: 30, crash: 13, power: 9, eat: 22, babysteps: 0, post: 65, nomail: 75, grump: 33, topple: 36 };
/** What comes after a clip that does not end standing still. */
const THEN: Partial<Record<Clip, Clip>> = { book: 'read', right: 'quiz', wrong: 'quiz' };
/** These end in a picture of their own, and he stays in it. */
const STAYS: readonly Clip[] = ['bury', 'treasure', 'post', 'nomail', 'topple', 'carpet'];
/** These begin in the middle of something: a picture of him standing about would only flash up before them. */
const BUSY: readonly Clip[] = ['chest', 'bury', 'quiz', 'dig', 'babysteps', 'cable', 'paint', 'night', 'carpet', 'power', 'crash', ...OTHERS];
/** What is likely to be wanted next. Only fetched: each takes a lot of memory once decoded. */
const SOON: Partial<Record<Clip, readonly Clip[]>> = { book: ['found', 'toss'], quiz: ['right', 'wrong', 'bury'], dig: ['treasure'], chest: ['quiz'], cable: ['power'] };
/** The frame at which a clip gets to the point: pages leave the book, or he shrugs. `onCue` is called then. */
const CUE: Partial<Record<Clip, number>> = { found: 15, toss: 24 };
/** Two pages are turned in a loop of reading. He looks up only between them, and not before the first. */
const PAGE = { every: 22, from: 4, to: 17 };
const between = (f: number) => f > PAGE.to && (f % PAGE.every > PAGE.to || f % PAGE.every < PAGE.from);
/** How far a list is pulled when he reaches for the book, and when he has it open. */
const REACH = 0.25;
const OPEN = 1.4;

const sheets = new Map<Clip, Promise<ImageBitmap>>();
/** A decoded clip takes about 30 MB, so only the current one and the one it flows into stay. */
const KEEP = 2;
/** How many yetis are drawing from a clip. One that is no longer kept is freed as soon as nobody is. */
const users = new Map<ImageBitmap, number>();
const dropped = new WeakSet<ImageBitmap>();
/** Safari does not see how much memory waits for its garbage collector, and closes the page when it runs out. */
const tidy = (i: ImageBitmap) => {
  if (dropped.has(i) && !users.has(i)) i.close();
};
const take = (i: ImageBitmap) => users.set(i, (users.get(i) ?? 0) + 1);
const give = (i: ImageBitmap | undefined) => {
  if (!i) return;
  const n = (users.get(i) ?? 1) - 1;
  if (n) users.set(i, n);
  else users.delete(i);
  tidy(i);
};
const fetched = (clip: Clip) => fetch(`${import.meta.env.BASE_URL}mascot/${clip}.avif?v=${info(clip).v}`);
async function load(clip: Clip): Promise<ImageBitmap> {
  const r = await fetched(clip);
  if (!r.ok) throw new Error(String(r.status));
  // Decoded off the main thread, once. Drawing from an <img> this large decodes it again in the middle of a frame,
  // and asking for a smaller bitmap does the shrinking on the main thread.
  return createImageBitmap(await r.blob());
}
function decoded(clip: Clip): Promise<ImageBitmap> {
  const s = sheets.get(clip) ?? load(clip);
  // Last used goes to the end of the line.
  sheets.delete(clip);
  sheets.set(clip, s);
  s.catch(() => sheets.delete(clip));
  for (const [old, sheet] of sheets)
    if (sheets.size > KEEP) {
      sheets.delete(old);
      void sheet.then((i) => (dropped.add(i), tidy(i)), () => undefined);
    }
  return s;
}
/** The clip itself when it has been drawn, otherwise idle. */
const has = (c: Clip): Clip => (CLIPS[c] ? c : 'idle');
/** The little one's first steps are his also when that clip is not there. */
const role = (pose: MascotPose, pull: boolean, look: Look) => casting(pull ? 'book' : pose === 'steps' ? 'babysteps' : has(DOES[pose]), look, there);
const info = (c: Clip) => CLIPS[c] ?? CLIPS.idle;
const there = (c: Clip) => !!CLIPS[c];
/** Decoded and waiting, for a scene in which several start together. False when one of them cannot be had. */
export const ready = (poses: readonly MascotPose[]): Promise<boolean> =>
  poses.every((p) => CLIPS[DOES[p]]) ? Promise.all(poses.map((p) => decoded(DOES[p]))).then(() => true, () => false) : Promise.resolve(false);
/** Fetched, so that the moment it is needed it is here. */
export const prepare = (p: MascotPose) => void (CLIPS[DOES[p]] && fetched(DOES[p]).catch(() => undefined));
export const drawn = (p: MascotPose) => there(DOES[p]);
/** He stands about for a while, then keeps still: nothing should wave at someone who is reading. */
const FIDGET = 3;
const STAND = 7 * FRAME.fps;
/** After being woken he nods off again. */
const NOD = 2600;

interface Props {
  pose?: MascotPose;
  size?: number;
  /** Set while a list is pulled, 1 where letting go refreshes: he takes out his book under the finger, without renders. Then he reads until `react`. */
  pull?: RefObject<number | undefined>;
  /** From 0 to 1, while a button is held for example: his clip is wherever this is, without renders. */
  held?: RefObject<number>;
  /** Let people poke him. */
  pokeable?: boolean;
  /** Something nice happened: a new `n` plays this once, from whatever he is doing. */
  react?: { pose: MascotPose; n: number };
  /** A clip got to its point. */
  onCue?: () => void;
  /** A clip that does not go on for ever is over. */
  onEnd?: () => void;
  /** Always the big one, for trying on clothes. */
  grown?: boolean;
}

/** The yeti. He never speaks: put words next to him, not in his mouth. Decorative, so hidden from screen readers. */
export function Mascot({ pose = 'idle', size = 160, pull, held, pokeable = true, react, onCue, onEnd, grown }: Props) {
  const account = useAccount();
  const { wear } = usePrefs();
  const small = grown ? undefined : little(account);
  const clothes = small ? undefined : outfit(wear);
  const colour = wear === 'gold' ? 'gold' : account ? authorColor(account.pubkey).body : undefined;
  const own = has(DOES[pose]);
  const dressed = role(pose, !!pull, { little: !!small && !pull, outfit: clothes })('idle') !== 'idle';
  const canvas = useRef<HTMLCanvasElement>(null);
  const play = useRef<(clip: Clip) => void>(() => {});
  const pokes = useRef<number[]>([]);
  const cue = useRef(onCue);
  const over = useRef(onEnd);
  useEffect(() => {
    cue.current = onCue;
    over.current = onEnd;
  });
  const h = Math.round((size * FRAME.h) / FRAME.w);
  const w = Math.min(FRAME.w, Math.round(size * Math.min(3, typeof devicePixelRatio === 'number' ? devicePixelRatio : 2)));

  useEffect(() => {
    const el = canvas.current!;
    const dyed = colour ? (colour === 'gold' ? GOLD : rgb(colour)) : undefined;
    // Reading pixels back from the graphics chip is what makes dyeing slow, so then he is drawn without it.
    const g = el.getContext('2d', { willReadFrequently: !!dyed })!;
    const real = role(pose, !!pull, { little: !!small && !pull, outfit: clothes });
    /** How the clip that is really drawn is laid out: the little one has his own. */
    const info = (c: Clip) => CLIPS[real(c)] ?? CLIPS.idle;
    const sheet = (c: Clip) => decoded(real(c));
    const get = (c: Clip) => fetched(real(c));
    let clip: Clip = has(DOES[pose]);
    let img: ImageBitmap | undefined;
    let before: { img: ImageBitmap; clip: Clip; frame: number; at: number } | undefined;
    let began = 0;
    let shown = -1;
    let raf = 0;
    let asked = 0;
    /** The clip on its way, and the one that could not be had. */
    let pending: Clip | undefined;
    let failed: Clip | undefined;
    let rest = 0;
    let nod = 0;
    /** What he does once he has read to the end of the page. */
    let next: Clip | undefined;
    let cued = false;
    let ended = false;
    const own = clip;
    let seen = false;
    let gone = false;

    const cell = (i: ImageBitmap, c: Clip, f: number) => {
      const { cols } = info(c);
      g.drawImage(i, (f % cols) * FRAME.w, Math.floor(f / cols) * FRAME.h, FRAME.w, FRAME.h, 0, 0, el.width, el.height);
    };
    const draw = (f: number, now: number) => {
      if (!img) return;
      const mix = before ? Math.min(1, (now - before.at) / 140) : 1;
      if (f === shown && mix === 1 && !before) return;
      shown = f;
      g.clearRect(0, 0, el.width, el.height);
      el.dataset['on'] = clip;
      if (before && mix < 1) cell(before.img, before.clip, before.frame);
      g.globalAlpha = mix;
      cell(img, clip, f);
      g.globalAlpha = 1;
      if (dyed && tinted(clip) && (!before || tinted(before.clip))) {
        const px = g.getImageData(0, 0, el.width, el.height);
        dye(px.data, dyed);
        g.putImageData(px, 0, 0);
      }
      if (mix === 1) {
        give(before?.img);
        before = undefined;
      }
    };
    const start = (wanted: Clip) => {
      const next = has(wanted);
      const mine = ++asked;
      pending = next;
      failed = undefined;
      void sheet(next).then(
        (i) => {
          if (gone || mine !== asked) return;
          pending = undefined;
          take(i);
          if (img && shown >= 0) {
            give(before?.img);
            before = { img, clip, frame: shown, at: performance.now() };
          } else give(img);
          img = i;
          clip = next;
          began = performance.now();
          shown = -1;
          cued = false;
          ended = false;
          wake();
        },
        () => {
          if (mine !== asked) return;
          pending = undefined;
          failed = next;
          // The still is better than nobody.
          el.parentElement?.removeAttribute('data-late');
        },
      );
    };
    /** Asks once. A clip that cannot be had is left alone until there is a reason to think it can. */
    const want = (c: Clip) => {
      if (pending || failed === c) return false;
      start(c);
      return true;
    };
    const tick = (now: number) => {
      raf = 0;
      // The first clip is still on its way; it wakes him when it is here.
      if (!img) return;
      if (held) {
        draw(Math.round(Math.min(1, Math.max(0, held.current)) * (info(clip).frames - 1)), now);
        return wake();
      }
      const p = pull?.current;
      if (p !== undefined && CLIPS.book) {
        next = undefined;
        if (clip !== 'book') { want('book'); if (failed === 'book') return; }
        else {
          const f = Math.round(Math.min(1, Math.max(0, (p - REACH) / (OPEN - REACH))) * (info('book').frames - 1));
          draw(f, now);
          // Let go, he carries on from here.
          began = now - (f / FRAME.fps) * 1000;
        }
      }
      else {
        const { frames, loop } = info(clip);
        const f = Math.floor(((now - began) / 1000) * FRAME.fps);
        const at = CUE[clip];
        if (at !== undefined && f >= at && !cued) { cued = true; cue.current?.(); }
        if (clip === 'read' && next && between(f) && want(next)) next = undefined;
        if (calm()) { draw(STILL[clip] ?? 0, now); if (!before) return; }
        else if (clip === 'idle') {
          const at = f % (frames * FIDGET + STAND);
          if (at < frames * FIDGET || pull) draw(at % frames, now);
          else {
            draw(0, now);
            clearTimeout(rest);
            if (!before) return void (rest = window.setTimeout(wake, ((frames * FIDGET + STAND - at) / FRAME.fps) * 1000));
          }
        } else if (loop) draw(f % frames, now);
        else if (f < frames) draw(f, now);
        else {
          if (!ended) { ended = true; over.current?.(); }
          if (STAYS.includes(clip)) return;
          const then = THEN[clip];
          if (then) return void want(then);
          // Over, and he stands still. The next clip wakes him when it is here; until then there is nothing to draw.
          if (want('idle') && info(own).loop && own !== 'idle' && !(own === 'cable' && navigator.onLine)) {
            clearTimeout(nod);
            nod = window.setTimeout(() => start(own), NOD);
          }
          return;
        }
      }
      wake();
    };
    const wake = () => { if (!raf && seen && !gone && !document.hidden) raf = requestAnimationFrame(tick); };
    /** In view again, or connected again: what failed may work now. */
    const again = () => {
      if (failed && seen && !document.hidden) {
        failed = undefined;
        if (!img) start(own);
      }
      wake();
    };
    play.current = (c) => {
      clearTimeout(nod);
      if (clip !== 'read' && clip !== 'book' && pending !== 'read' && pending !== 'book') return start(c);
      next = c;
      void sheet(c).catch(() => {});
      wake();
    };
    // The sheets are large, so nothing is fetched before he comes into view. In the feed he waits above the first note.
    let idle = 0;
    const io = new IntersectionObserver(([e]) => {
      // Touching the edge from outside counts as intersecting, hence the ratio.
      const was = seen;
      seen = (e?.intersectionRatio ?? 0) > 0;
      if (seen && !idle) {
        if (!img) start(pull?.current !== undefined ? has('book') : clip);
        // Ready for the next moment, once the current one is on screen.
        idle = window.setTimeout(() => {
          const at = pull ? 'book' : own;
          if (pull) void sheet('read').catch(() => {});
          else if (!SOON[at] && !STAYS.includes(at) && !OTHERS.includes(at)) void sheet('idle').catch(() => {});
          for (const c of SOON[at] ?? []) if (there(c)) void get(c).catch(() => {});
        }, 400);
      }
      if (seen && !was) again();
      else wake();
    }, { threshold: [0, 0.02] });
    io.observe(el);
    document.addEventListener('visibilitychange', again);
    addEventListener('online', again);
    /** The plug is in. If the notes take his place before he is done, the end of it is seen below them. */
    let current = 0;
    const powered = () => {
      if (own !== 'cable' || !seen || document.hidden || !there('power')) return;
      current = performance.now();
      start('power');
    };
    addEventListener('online', powered);
    return () => { gone = true; give(img); give(before?.img); cancelAnimationFrame(raf); [idle, rest, nod].forEach(clearTimeout); io.disconnect(); document.removeEventListener('visibilitychange', again); removeEventListener('online', again); removeEventListener('online', powered); if (current && performance.now() - current < 1500) void scene({ id: 'power' }); };
    // `small` only grows by the day; whether he is little is what counts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pose, pull, held, clothes, !small, colour]);

  const last = useRef(react?.n);
  useEffect(() => {
    if (react && last.current !== react.n && !calm()) play.current(DOES[react.pose]);
    last.current = react?.n;
  }, [react]);

  const poke = () => {
    haptic();
    if (calm()) return;
    const now = Date.now();
    pokes.current = [...pokes.current.filter((t) => now - t < 2500), now];
    if (pokes.current.length >= 3) { pokes.current = []; play.current('celebrate'); }
    else play.current('startled');
  };
  return (
    <span className={css['yeti']} data-pose={pose} data-yeti="" data-late={BUSY.includes(own) || dressed ? '' : undefined} aria-hidden="true" style={{ width: size, height: h, backgroundImage: `url(${import.meta.env.BASE_URL}mascot/still.webp)` }} onPointerDown={pokeable && !OTHERS.includes(own) ? poke : undefined}>
      <canvas key={colour ? 'dyed' : ''} ref={canvas} style={small && dressed ? { transform: `scale(${small.toFixed(3)})`, transformOrigin: '50% 94%' } : undefined} width={w} height={Math.round((w * FRAME.h) / FRAME.w)} />
    </span>
  );
}
