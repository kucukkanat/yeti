import { useLayoutEffect, useRef } from 'react';
import { IconButton, move, Pressable, wobble } from '@/ui';
import css from './compose.module.css';
import type { Attachment } from './pictures';

/** Not a rule of the network: it is where the feed folds a note, so the ring shows how much people see at a glance. */
export const FOLD = 420;
const R = 11;
const ROUND = 2 * Math.PI * R;

/** Fills up as the note grows and wobbles when it is about to get long. */
export function Ring({ count }: { count: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const share = Math.min(1, count / FOLD);
  const zone = count > FOLD ? 2 : share > 0.9 ? 1 : 0;
  const before = useRef(zone);
  useLayoutEffect(() => {
    if (zone > before.current && ref.current) void wobble(ref.current);
    before.current = zone;
  }, [zone]);
  if (count < FOLD / 3) return null;
  return (
    <span ref={ref} className={css['ring']} data-zone={zone} role="status" aria-label={zone === 2 ? 'Long note, folded in the feed' : `${FOLD - count} characters until the feed folds this note`}>
      {zone > 0 && <span aria-hidden="true">{zone === 2 ? 'Long note' : FOLD - count}</span>}
      <svg viewBox="0 0 28 28" width="28" height="28" aria-hidden="true">
        <circle cx="14" cy="14" r={R} fill="none" stroke="currentColor" strokeWidth="4" opacity="0.18" />
        <circle cx="14" cy="14" r={R} fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeDasharray={ROUND} strokeDashoffset={ROUND * (1 - share)} transform="rotate(-90 14 14)" />
      </svg>
    </span>
  );
}

/** A tool with a sign instead of an icon. Keeps the keyboard up. */
export const Pick = ({ label, sign, onPick }: { label: string; sign: string; onPick(): void }) => (
  <Pressable className={css['sign']} aria-label={label} onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()} onClick={onPick}>
    {sign}
  </Pressable>
);

export function PictureCard({ picture, busy, onAlt, onRemove }: { picture: Attachment; busy: boolean; onAlt(alt: string): void; onRemove(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    void move(el).set({ y: -160, rotate: -9, scale: 0.8 }).to({ y: 0, rotate: 0, scale: 1 }, { spring: 'heavy' });
    // The ones already there make room.
    let i = 0;
    for (let p = el.previousElementSibling; p; p = p.previousElementSibling) void move(p as HTMLElement).kick({ x: -160 / ++i, rotate: -70 / i });
  }, []);
  const remove = () => void move(ref.current!).to({ scale: 0.3, rotate: 12, opacity: 0 }).then(onRemove);
  return (
    <div ref={ref} className={css['picture']}>
      {picture.kind === 'video' ? (
        <video src={`${picture.preview}#t=0.001`} muted playsInline preload="metadata" style={{ aspectRatio: `${picture.width} / ${picture.height}` }} />
      ) : (
        <img src={picture.preview} alt="" draggable={false} style={{ aspectRatio: `${picture.width} / ${picture.height}` }} />
      )}
      <IconButton icon="close" size={18} label={picture.kind === 'video' ? 'Remove video' : 'Remove picture'} className={css['remove']} disabled={busy} onClick={remove} />
      <input aria-label={picture.kind === 'video' ? 'Describe this video' : 'Describe this picture'} placeholder="Describe it" value={picture.alt} readOnly={busy} maxLength={1000} onChange={(e) => onAlt(e.target.value)} />
    </div>
  );
}
