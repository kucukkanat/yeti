import { useEffect, useImperativeHandle, useLayoutEffect, useRef, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { useNoteStats, type NostrEvent } from '@/nostr';
import { haptic, Icon, move, Pressable, type IconName } from '@/ui';
import { fanPoints, SIZE } from './fan-points';
import css from './fan.module.css';

export interface FanItem {
  label: string;
  icon: IconName;
  on?: boolean;
  run(at: [number, number]): void;
}
export interface FanHandle {
  /** The finger is still down and moving. */
  over(x: number, y: number): void;
  /** Lifted: picks what is underneath, or leaves the fan open for a tap. */
  release(x: number, y: number): void;
}
/** Actions that fan out from a long press. Slide onto one and let go, or lift and tap. */
export function Fan({ note, x, y, items, onClose, ref }: { note: NostrEvent; x: number; y: number; items(stats: { liked: boolean; reposted: boolean }): FanItem[]; onClose(): void; ref: Ref<FanHandle> }) {
  const stats = useNoteStats(note.id);
  const list = items(stats);
  const root = useRef<HTMLDivElement>(null);
  const hot = useRef(-1);
  const closing = useRef(false);
  const touched = useRef(false);
  const points = fanPoints(x, y, list.length, innerWidth, innerHeight);
  const buttons = () => [...(root.current?.querySelectorAll<HTMLElement>('[data-fan]') ?? [])];

  useLayoutEffect(() => {
    buttons().forEach((b, i) => {
      const [px, py] = points[i]!;
      void move(b).set({ x: x - px, y: y - py, scale: 0.2, opacity: 0 }).to({ x: 0, y: 0, scale: 1, opacity: 1 }, { spring: 'bouncy', delay: i * 26 });
    });
    buttons()[0]?.focus({ preventScroll: true });
    // Once, when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const leave = (then?: () => void) => {
    if (closing.current) return;
    closing.current = true;
    const scrim = root.current?.firstElementChild as HTMLElement | null;
    if (scrim) void move(scrim).to({ opacity: 0 });
    void Promise.all(
      buttons().map((b, i) => {
        const [px, py] = points[i]!;
        return move(b).to({ x: (x - px) * 0.8, y: (y - py) * 0.8, scale: 0.3, opacity: 0 }, { spring: 'snappy' });
      }),
    ).then(onClose);
    then?.();
  };
  const light = (i: number) => {
    if (i === hot.current) return;
    hot.current = i;
    if (i >= 0) haptic();
    buttons().forEach((b, n) => {
      b.toggleAttribute('data-hot', n === i);
      void move(b).to({ scale: n === i ? 1.24 : 1 }, { spring: 'bouncy' });
    });
  };
  const near = (px: number, py: number) => points.findIndex(([a, b]) => Math.hypot(a - px, b - py) < SIZE * 0.72);
  useImperativeHandle(ref, () => ({
    over: (px, py) => light(near(px, py)),
    release: (px, py) => {
      const i = near(px, py);
      if (i >= 0) leave(() => list[i]!.run(points[i]!));
    },
  }));
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      leave();
    };
    addEventListener('keydown', esc, true);
    return () => removeEventListener('keydown', esc, true);
  });

  return createPortal(
    <div
      ref={root}
      className={css['fan']}
      role="menu"
      aria-label="Actions for this note"
      onKeyDown={(e) => e.currentTarget.setAttribute('data-keys', '')}
      onPointerDown={() => (touched.current = true)}
      onClickCapture={(e) => {
        // Lifting the finger that opened the fan may count as a tap on it. Only a new touch does.
        if (!touched.current && e.detail) e.stopPropagation();
      }}
    >
      <div className={css['scrim']} onClick={() => leave()} />
      {list.map((it, i) => (
        <Pressable
          key={it.label}
          role="menuitem"
          data-fan=""
          data-on={it.on ? '' : undefined}
          className={css['item']}
          style={{ left: points[i]![0] - SIZE / 2, top: points[i]![1] - SIZE / 2 }}
          onClick={() => leave(() => it.run(points[i]!))}
        >
          <Icon name={it.icon} size={26} filled={it.icon === 'like' && !!it.on} />
          <span className={css['label']}>{it.label}</span>
        </Pressable>
      ))}
    </div>,
    document.body,
  );
}
