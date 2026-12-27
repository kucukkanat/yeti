import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { authorColor, Avatar, Icon, Mascot, Pressable, Spinner, toast, toastError, type MascotPose } from '@/ui';
import { calm, haptic, hop, move } from '@/ui/motion';
import css from './account.module.css';
import { pickFile, profilePicture } from './photo.ts';

export async function copy(text: string, done = 'Copied') {
  try {
    await navigator.clipboard.writeText(text);
    haptic();
    toast(done);
    return true;
  } catch {
    toast('Copying is blocked here. Press and hold the text instead.');
    return false;
  }
}

export const Foot = ({ children }: { children: ReactNode }) => <div className={css['foot']}>{children}</div>;

/** The yeti arrives with a hop and does not mind being poked. Up to a point. */
export function Yeti({ pose, size }: { pose: MascotPose; size: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const pokes = useRef(0);
  const [fed, setFed] = useState(false);
  useLayoutEffect(() => {
    if (ref.current) void move(ref.current).set({ y: 60, opacity: 0 }).to({ y: 0, opacity: 1 }, { spring: 'bouncy', delay: 60 });
  }, []);
  useEffect(() => {
    if (!fed) return;
    const t = setTimeout(() => setFed(false), 1800);
    return () => clearTimeout(t);
  }, [fed]);
  return (
    <div
      ref={ref}
      aria-hidden="true"
      onClick={(e) => {
        if (++pokes.current % 5) void hop(e.currentTarget, 0.8);
        else {
          setFed(true);
          void move(e.currentTarget).kick({ rotate: 420 });
        }
      }}
    >
      <Mascot pose={fed ? 'shrug' : pose} size={size} />
    </div>
  );
}

const HOLD_MS = 1200;
/**
 * For things that cannot be undone. Hold it until it fills up. Without a pointer (keyboard, screen reader)
 * it asks for a second press instead.
 */
export function HoldButton({ children, again, onDone, progress }: { children: string; again: string; onDone(): void; /** How full it is, from 0 to 1, for something that moves along with it. */ progress?: React.RefObject<number> }) {
  const fill = useRef<HTMLSpanElement>(null);
  const run = useRef<Animation | null>(null);
  const [armed, setArmed] = useState(false);
  const last = useRef<Animation | null>(null);
  const start = () => {
    const a = fill.current!.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: HOLD_MS, fill: 'forwards' });
    // Pressed again while it drains, it goes on from there.
    a.currentTime = last.current?.playState === 'running' ? last.current.currentTime : 0;
    last.current?.cancel();
    last.current = run.current = a;
    const tell = () => {
      if (!progress || last.current !== a) return;
      progress.current = Number(a.currentTime ?? 0) / HOLD_MS;
      if (a.playState === 'running') requestAnimationFrame(tell);
    };
    tell();
    haptic();
    a.onfinish = () => {
      if (run.current !== a || a.playbackRate < 0) return;
      run.current = null;
      haptic('success');
      // The finger is still down. Whatever appears under it must not be pressed by letting go.
      const eat = (e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
      };
      addEventListener('click', eat, { capture: true });
      const over = () => setTimeout(() => removeEventListener('click', eat, { capture: true }), 60);
      for (const t of ['pointerup', 'pointercancel']) addEventListener(t, over, { once: true });
      onDone();
    };
  };
  const stop = () => {
    const a = run.current;
    run.current = null;
    if (!a) return;
    // Drains from wherever it got to.
    a.updatePlaybackRate(-3);
    a.play();
  };
  useEffect(() => () => run.current?.cancel(), []);
  return (
    <button
      type="button"
      className={css['hold']}
      onPointerDown={(e) => {
        if (e.isPrimary && !e.button) start();
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onPointerLeave={stop}
      onContextMenu={(e) => e.preventDefault()}
      onClick={(e) => {
        // detail is 0 when the click did not come from a pointer.
        if (e.detail) return;
        if (armed) {
          if (progress) progress.current = 1;
          onDone();
        } else setArmed(true);
      }}
    >
      <span ref={fill} className={css['fill']} />
      <span aria-live="polite">{armed ? again : children}</span>
    </button>
  );
}

/** A few exclusive choices. The knob has some weight. */
export function Segments<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange(v: T): void }) {
  const knob = useRef<HTMLSpanElement>(null);
  const first = useRef(true);
  const i = options.findIndex((o) => o.value === value);
  useLayoutEffect(() => {
    const el = knob.current;
    if (!el) return;
    const x = i * el.offsetWidth;
    if (first.current) move(el).set({ x });
    else void move(el).to({ x }, { spring: 'heavy' });
    first.current = false;
  }, [i]);
  const step = (d: number) => {
    const next = options[(i + d + options.length) % options.length]!;
    onChange(next.value);
  };
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={css['segments']}
      onKeyDown={(e) => {
        const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (!d) return;
        e.preventDefault();
        step(d);
        (e.currentTarget.querySelectorAll('button')[(i + d + options.length) % options.length] as HTMLElement).focus();
      }}
    >
      <span ref={knob} className={css['knob']} style={{ width: `calc((100% - 8px) / ${options.length})` }} />
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          tabIndex={o.value === value ? 0 : -1}
          onClick={() => {
            haptic();
            onChange(o.value);
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Someone's picture with a camera on it. `onPick` uploads and returns when it is stored. */
export function PhotoButton({ pubkey, size, picture, onPicked }: { pubkey: string; size: number; picture?: string | undefined; onPicked(url: Promise<string>): void }) {
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const img = useRef<HTMLImageElement>(null);
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);
  useLayoutEffect(() => {
    if (preview && img.current) void move(img.current).set({ scale: 0.7, y: -30 }).to({ scale: 1, y: 0 }, { spring: 'bouncy' });
  }, [preview]);
  const pick = async () => {
    // Straight from the tap: after waiting for anything Safari does not open the picker.
    const file = await pickFile('image/*');
    if (!file) return;
    setBusy(true);
    try {
      const blob = await profilePicture(file);
      setPreview(URL.createObjectURL(blob));
      const { client, uploadBlob } = await import('@/nostr');
      const url = uploadBlob(client, blob).then((u) => u.url);
      url.catch(() => undefined);
      onPicked(url);
      await url;
      haptic('success');
    } catch (e) {
      setPreview(null);
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  const box = { width: size * 0.8, height: size * 0.85, margin: `${size * 0.075}px ${size * 0.1}px` };
  return (
    <Pressable className={css['photo']} aria-label={preview || picture ? 'Change photo' : 'Add a photo'} aria-busy={busy} onClick={() => void pick()}>
      {preview ? <img ref={img} src={preview} alt="" className={css['preview']} style={box} /> : <Avatar pubkey={pubkey} size={size} />}
      {busy && (
        <span className={css['busy']} style={{ inset: `${size * 0.075}px ${size * 0.1}px` }}>
          <Spinner label="Uploading" />
        </span>
      )}
      <span className={css['badge']}>
        <Icon name="camera" size={21} />
      </span>
    </Pressable>
  );
}

/** A row of overlapping people who tumble in, and jump together when `gather` changes to true. */
export function Flock({ people, gather, size = 46 }: { people: string[]; gather: boolean; size?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const was = useRef(gather);
  useLayoutEffect(() => {
    if (calm()) return;
    [...(ref.current?.children ?? [])].forEach((el, i) => {
      void move(el as HTMLElement)
        .set({ y: -70 - i * 8, rotate: (i % 2 ? 1 : -1) * (30 + i * 9), opacity: 0 })
        .to({ y: 0, rotate: 0, opacity: 1 }, { spring: 'bouncy', delay: 60 + i * 45 });
    });
  }, []);
  useLayoutEffect(() => {
    if (was.current === gather) return;
    was.current = gather;
    const all = [...(ref.current?.children ?? [])] as HTMLElement[];
    const middle = (all.length - 1) / 2;
    all.forEach((el, i) => {
      if (gather) void move(el).kick({ x: (middle - i) * 190, y: -330 - (i % 3) * 60, rotate: (middle - i) * 60 });
      else void move(el).kick({ y: 90, rotate: (i - middle) * 40 });
    });
  }, [gather]);
  return (
    <span ref={ref} className={css['flock']} aria-hidden="true">
      {people.map((p) => (
        <span key={p}>
          <Avatar pubkey={p} size={size} />
        </span>
      ))}
    </span>
  );
}
export const colorsOf = (people: string[]) => people.map((p) => authorColor(p).body);
