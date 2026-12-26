import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Media } from '@/nostr';
import { Icon, move, Velocity, VideoPlayer } from '@/ui';
import { setThemeColor } from '@/ui/viewport';
import css from './media.module.css';
import { contain, limits, MAX_ZOOM, poseOver, rest, rubber, zoomAt, type Box, type Pose } from './zoom.ts';

const GAP = 18;
const SLOP = 7;
const screenBox = (): Box => ({ width: innerWidth, height: innerHeight });
const visible = (r: DOMRect) => r.width > 0 && r.bottom > 40 && r.top < innerHeight - 40 && r.right > 0 && r.left < innerWidth;

let current: { close(): void } | null = null;

/**
 * Shows pictures full screen, growing out of the thumbnail. Lives beside the app, not in the screen
 * stack, because it needs the whole display. It adds one history entry so that back closes it.
 */
export function openViewer(media: Media[], index: number, from: HTMLElement | null) {
  if (current || !media.length) return;
  const host = document.createElement('div');
  document.body.append(host);
  const app = document.getElementById('root');
  const focused = document.activeElement as HTMLElement | null;
  const root = createRoot(host);
  app?.setAttribute('inert', '');
  history.pushState({ ...(history.state as object | null), viewer: true }, '');
  const controls: { leave?: () => Promise<void> } = {};
  let closing = false;
  const popped = () => {
    if (closing) return;
    closing = true;
    removeEventListener('popstate', popped);
    app?.removeAttribute('inert');
    // Screens repaint the status bar on this event.
    dispatchEvent(new Event('appearance'));
    void (controls.leave?.() ?? Promise.resolve()).then(() => {
      root.unmount();
      host.remove();
      current = null;
      if (focused?.isConnected) focused.focus({ preventScroll: true });
    });
  };
  addEventListener('popstate', popped);
  current = { close: () => !closing && history.back() };
  root.render(<Viewer media={media} start={index} from={from} controls={controls} close={current.close} />);
}

/** Thumbnails of one note sit in one grid, so the picture can return to its own place after swiping. */
const thumbOf = (from: HTMLElement | null, i: number) => (from?.parentElement?.children[i] as HTMLElement | undefined) ?? null;

interface Props {
  media: Media[];
  start: number;
  from: HTMLElement | null;
  controls: { leave?: () => Promise<void> };
  close(): void;
}
function Viewer({ media, start, from, controls, close }: Props) {
  const [index, setIndex] = useState(start);
  const [bare, setBare] = useState(false);
  const [sizes, setSizes] = useState<Record<number, Box>>({});
  const root = useRef<HTMLDivElement>(null);
  const shade = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const items = useRef(new Map<number, HTMLElement>());
  const at = useRef(start);
  const [box, setBox] = useState(screenBox);

  const natural = (i: number): Box => {
    const m = media[i]!;
    return sizes[i] ?? (m.width && m.height ? { width: m.width, height: m.height } : { width: 4000, height: 3000 });
  };
  const fitted = (i: number) => contain(natural(i), box);
  const latest = useRef({ fitted, media, close });
  useLayoutEffect(() => {
    latest.current = { fitted, media, close };
  });

  useLayoutEffect(() => {
    setThemeColor('rgb(0, 0, 0)');
    root.current!.focus({ preventScroll: true });
    const screen = screenBox();
    void move(track.current!).set({ x: -start * (screen.width + GAP) });
    const el = items.current.get(start)!;
    const r = from?.getBoundingClientRect();
    if (r && visible(r)) {
      void move(el).set(poseOver(r, latest.current.fitted(start), screen)).to({ x: 0, y: 0, scale: 1 }, { spring: 'snappy' });
      from!.style.visibility = 'hidden';
    } else void move(el).set({ scale: 0.9, opacity: 0 }).to({ scale: 1, opacity: 1 });
    void move(shade.current!).set({ opacity: 0 }).to({ opacity: 1 });
    let hidden = r && visible(r) ? from : null;
    controls.leave = async () => {
      const i = at.current;
      const item = items.current.get(i)!;
      const thumb = thumbOf(from, i);
      if (hidden && hidden !== thumb) hidden.style.visibility = '';
      const to = thumb?.getBoundingClientRect();
      root.current?.setAttribute('data-leaving', '');
      const fade = move(shade.current!).to({ opacity: 0 });
      if (to && visible(to)) {
        thumb!.style.visibility = 'hidden';
        hidden = thumb;
        await move(item).to(poseOver(to, latest.current.fitted(i), screenBox()), { spring: 'snappy' });
      } else {
        const m = move(item);
        await m.to({ y: m.get('y') + Math.sign(m.get('y') || 1) * 120, scale: m.get('scale') * 0.9, opacity: 0 });
      }
      await fade;
      if (hidden) hidden.style.visibility = '';
    };
    // Built once per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const f = () => {
      setBox(screenBox());
      void move(track.current!).set({ x: -at.current * (innerWidth + GAP) });
    };
    addEventListener('resize', f);
    return () => removeEventListener('resize', f);
  }, []);

  const go = (i: number, velocity = 0) => {
    const next = Math.max(0, Math.min(media.length - 1, i));
    const old = items.current.get(at.current);
    if (next !== at.current && old) void move(old).to({ x: 0, y: 0, scale: 1 });
    at.current = next;
    setIndex(next);
    void move(track.current!).to({ x: -next * (innerWidth + GAP) }, { spring: 'snappy', velocity: { x: velocity * 1000 } });
  };
  const goRef = useRef(go);
  useLayoutEffect(() => {
    goRef.current = go;
  });

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowRight') goRef.current(at.current + 1);
      else if (e.key === 'ArrowLeft') goRef.current(at.current - 1);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    addEventListener('keydown', key, true);
    return () => removeEventListener('keydown', key, true);
  }, [close]);

  // Fingers. Everything here writes to the DOM; React only hears about the picture that is shown.
  useEffect(() => {
    const el = root.current!;
    type P = { x: number; y: number };
    const down = new Map<number, P>();
    let mode: 'idle' | 'wait' | 'page' | 'dismiss' | 'pan' | 'pinch' = 'idle';
    let pose: Pose = { x: 0, y: 0, scale: 1 };
    let from: P = { x: 0, y: 0 };
    let spread = 1;
    let trackX = 0;
    let vx = new Velocity();
    let vy = new Velocity();
    let lastTap = { t: 0, x: 0, y: 0 };
    let tapTimer: ReturnType<typeof setTimeout> | undefined;
    let still = true;

    const item = () => move(items.current.get(at.current)!);
    const isImage = () => latest.current.media[at.current]!.kind === 'image';
    const size = () => latest.current.fitted(at.current);
    const read = (): Pose => ({ x: item().get('x'), y: item().get('y'), scale: item().get('scale') });
    const mid = (): P => {
      const p = [...down.values()];
      return { x: p.reduce((s, q) => s + q.x, 0) / p.length - innerWidth / 2, y: p.reduce((s, q) => s + q.y, 0) / p.length - innerHeight / 2 };
    };
    const distance = () => {
      const [a, b] = [...down.values()];
      return a && b ? Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) : 1;
    };
    /** Takes hold of whatever is moving, from where it is now. */
    const grip = () => {
      pose = read();
      from = mid();
      spread = distance();
      trackX = move(track.current!).get('x');
      vx = new Velocity();
      vy = new Velocity();
    };
    const settle = () => {
      const p = read();
      void item().to({ ...rest(p, size(), screenBox()), opacity: 1 }, { spring: 'snappy' });
      if (shade.current) void move(shade.current).to({ opacity: 1 });
    };

    const start = (e: PointerEvent) => {
      if ((e.target as Element).closest('[data-chrome]') || down.size >= 2 || (e.pointerType === 'mouse' && e.button)) return;
      down.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (down.size === 1) {
        still = true;
        mode = 'wait';
        grip();
      } else if (isImage()) {
        still = false;
        mode = 'pinch';
        clearTimeout(tapTimer);
        void move(track.current!).to({ x: -at.current * (innerWidth + GAP) });
        void move(shade.current!).to({ opacity: 1 });
        grip();
      }
    };
    const moved = (e: PointerEvent) => {
      if (!down.has(e.pointerId)) return;
      down.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const c = mid();
      const dx = c.x - from.x;
      const dy = c.y - from.y;
      vx.add(c.x, e.timeStamp);
      vy.add(c.y, e.timeStamp);
      if (mode === 'wait') {
        if (Math.hypot(dx, dy) < SLOP) return;
        still = false;
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          // The pointer is already gone.
        }
        const l = limits(size(), pose.scale, screenBox());
        // At the edge of a zoomed picture, going on sideways turns the page.
        const edge = pose.scale > 1.02 && Math.abs(dx) > Math.abs(dy) * 1.5 && Math.abs(pose.x) >= l.x - 1 && Math.sign(dx) === Math.sign(pose.x || dx);
        mode = pose.scale > 1.02 && !edge ? 'pan' : Math.abs(dx) > Math.abs(dy) || !isImage() ? 'page' : 'dismiss';
        grip();
        return;
      }
      if (mode === 'pinch') {
        const raw = (pose.scale * distance()) / spread;
        // Resistance beyond both ends.
        const scale = raw < 1 ? 1 - 0.45 * (1 - raw) : raw > MAX_ZOOM ? MAX_ZOOM + (raw - MAX_ZOOM) * 0.2 : raw;
        const z = zoomAt(pose, scale, from);
        void item().set({ scale, x: z.x + dx, y: z.y + dy });
      } else if (mode === 'pan') {
        const l = limits(size(), pose.scale, screenBox());
        void item().set({ x: rubber(pose.x + dx, l.x), y: rubber(pose.y + dy, l.y) });
      } else if (mode === 'page') {
        const min = -(latest.current.media.length - 1) * (innerWidth + GAP);
        const x = trackX + dx;
        void move(track.current!).set({ x: x > 0 ? rubber(x, 0) : x < min ? min + rubber(x - min, 0) : x });
      } else if (mode === 'dismiss') {
        const far = Math.min(1, Math.abs(dy) / 420);
        void item().set({ x: pose.x + dx * 0.9, y: pose.y + dy, scale: pose.scale * (1 - far * 0.28) });
        void move(shade.current!).set({ opacity: 1 - far * 0.75 });
      }
    };
    const end = (e: PointerEvent) => {
      if (!down.delete(e.pointerId)) return;
      const gone = e.type === 'pointercancel';
      if (mode === 'pinch' && down.size === 1) {
        // One finger left: carry on panning from here.
        mode = 'pan';
        grip();
        return;
      }
      if (down.size) return;
      const was = mode;
      mode = 'idle';
      const [sx, sy] = [gone ? 0 : vx.at(e.timeStamp), gone ? 0 : vy.at(e.timeStamp)];
      if (was === 'pinch') settle();
      else if (was === 'pan') {
        const p = read();
        const l = rest({ ...p, x: p.x + sx * 180, y: p.y + sy * 180 }, size(), screenBox());
        void item().to(l, { spring: 'gentle', velocity: { x: sx * 1000, y: sy * 1000 } });
      } else if (was === 'page') {
        const w = innerWidth + GAP;
        const off = move(track.current!).get('x') + at.current * w;
        const step = sx < -0.35 || (sx < 0.2 && off < -w * 0.45) ? 1 : sx > 0.35 || (sx > -0.2 && off > w * 0.45) ? -1 : 0;
        goRef.current(at.current + step, sx);
      } else if (was === 'dismiss') {
        const y = read().y;
        if (!gone && (Math.abs(sy) > 0.55 || Math.abs(y) > 130)) latest.current.close();
        else settle();
      } else if (was === 'wait' && still && !gone && isImage()) tapped(e);
      else if (was === 'wait') settle();
    };
    const tapped = (e: PointerEvent) => {
      settle();
      const now = e.timeStamp;
      if (now - lastTap.t < 280 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 40) {
        clearTimeout(tapTimer);
        lastTap.t = 0;
        const p = read();
        const to = p.scale > 1.05 ? { x: 0, y: 0, scale: 1 } : rest(zoomAt(p, 2.6, { x: e.clientX - innerWidth / 2, y: e.clientY - innerHeight / 2 }), size(), screenBox());
        void item().to(to, { spring: 'snappy' });
        return;
      }
      lastTap = { t: now, x: e.clientX, y: e.clientY };
      tapTimer = setTimeout(() => setBare((b) => !b), 290);
    };
    const wheel = (e: WheelEvent) => {
      if (!isImage()) return;
      e.preventDefault();
      const p = read();
      const scale = Math.max(1, Math.min(MAX_ZOOM, p.scale * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002))));
      void item().set(rest(zoomAt(p, scale, { x: e.clientX - innerWidth / 2, y: e.clientY - innerHeight / 2 }), size(), screenBox()));
    };
    el.addEventListener('pointerdown', start);
    el.addEventListener('pointermove', moved);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      clearTimeout(tapTimer);
      el.removeEventListener('pointerdown', start);
      el.removeEventListener('pointermove', moved);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      el.removeEventListener('wheel', wheel);
    };
  }, []);

  const shown = media[index]!;
  return (
    <div ref={root} className={css['viewer']} role="dialog" aria-modal="true" aria-label={shown.kind === 'video' ? 'Video' : 'Picture'} tabIndex={-1} data-bare={bare ? '' : undefined}>
      <div ref={shade} className={css['shade']} />
      <div ref={track} className={css['track']}>
        {media.map((m, i) => (
          <div key={m.url} className={css['page']} style={{ left: i * (box.width + GAP), width: box.width }} aria-hidden={i !== index}>
            {/* Neighbours load early so a swipe never shows an empty page. */}
            <div
              ref={(el) => {
                if (el) items.current.set(i, el);
                else items.current.delete(i);
              }}
              className={css['item']}
              style={fitted(i)}
            >
              {Math.abs(i - index) <= 1 &&
                (m.kind === 'video' ? (
                  <VideoPlayer media={m} full active={i === index} />
                ) : (
                  <img
                    src={m.url}
                    alt={m.alt ?? ''}
                    draggable={false}
                    decoding="async"
                    onLoad={(e) => {
                      const { naturalWidth: width, naturalHeight: height } = e.currentTarget;
                      if (width && height && !m.width) setSizes((s) => (s[i] ? s : { ...s, [i]: { width, height } }));
                    }}
                  />
                ))}
            </div>
          </div>
        ))}
      </div>
      <div className={css['top']} data-chrome="">
        <button type="button" className={css['round']} aria-label="Close" onClick={close}>
          <Icon name="close" size={24} stroke={2.4} />
        </button>
        {media.length > 1 && (
          <span className={css['count']} aria-live="polite">
            {index + 1} of {media.length}
          </span>
        )}
      </div>
      {shown.alt && (
        <p className={css['alt']} data-chrome="">
          {shown.alt}
        </p>
      )}
    </div>
  );
}
