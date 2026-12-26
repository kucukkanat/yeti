import { useLayoutEffect, useRef } from 'react';
import { Icon } from './Icon.tsx';
import type { IconName } from './icons.ts';
import { Pressable } from './controls.tsx';
import { calm, move, onFrame, Spring, type MoveValues } from './motion/index.ts';
import css from './TabBar.module.css';

export interface TabBarItem {
  id: string;
  label: string;
  icon: IconName;
  /** Unread count, or true for just a dot. */
  badge?: number | boolean;
}
/** What each icon does when it is picked: a push that it springs back from. */
const GREET: Record<string, MoveValues> = {
  home: { y: -300, scaleY: 3 },
  search: { rotate: -420, scale: 2 },
  chat: { scale: 5, rotate: 160 },
  bell: { rotate: 700 },
  person: { y: -240, scaleX: -2, scaleY: 2 },
};

/**
 * The marker behind the current tab moves like a drop: the front runs ahead, the back catches up. Lengths are
 * in tabs. Written straight to the element; picking another tab on the way just changes where both ends go.
 */
function useDrop(index: number, rail: boolean) {
  const el = useRef<HTMLDivElement>(null);
  const ends = useRef<{ a: Spring; b: Spring; stop: (() => void) | undefined }>(undefined);
  useLayoutEffect(() => {
    const now = (ends.current ??= { a: new Spring(index, 0.002), b: new Spring(index, 0.002), stop: undefined });
    const { a, b } = now;
    const draw = () => {
      if (!el.current) return;
      const long = 1 + Math.abs(b.value - a.value);
      const at = (Math.min(a.value, b.value) * 100).toFixed(2);
      // Volume stays about the same.
      const thin = Math.max(0.72, 1 - (long - 1) * 0.16);
      el.current.style.transform = rail ? `translateY(${at}%) scale(${thin.toFixed(3)},${long.toFixed(3)})` : `translateX(${at}%) scale(${long.toFixed(3)},${thin.toFixed(3)})`;
    };
    if (calm()) {
      a.jump(index);
      b.jump(index);
      return draw();
    }
    const ahead = index > (a.value + b.value) / 2;
    a.to(index, ahead ? 'heavy' : 'snappy');
    b.to(index, ahead ? 'snappy' : 'heavy');
    draw();
    now.stop ??= onFrame((ms) => {
      a.step(ms);
      b.step(ms);
      draw();
      if (a.settled && b.settled) now.stop = undefined;
      return !!now.stop;
    });
  }, [index, rail]);
  useLayoutEffect(() => () => {
    ends.current?.stop?.();
    if (ends.current) ends.current.stop = undefined;
  }, []);
  return el;
}

let bar: HTMLElement | null = null;
let tint: string | undefined;
const paint = () => {
  if (tint) bar?.style.setProperty('--feed-tint', tint);
  else bar?.style.removeProperty('--feed-tint');
};
/** A breath of the colour on screen for the bar. Only the bar: on the whole page every element would be styled again. */
export function tintBar(color: string | undefined) {
  tint = color;
  paint();
}
const setBar = (el: HTMLElement | null) => {
  bar = el;
  paint();
};

/** At the bottom on phones. With `rail` a column at the side, with words. */
export function TabBar({ items, current, rail = false, title, onPick, onCompose, onHelp }: { items: TabBarItem[]; current: string; rail?: boolean; title?: string; onPick(id: string): void; onCompose(): void; onHelp?(): void }) {
  const index = Math.max(0, items.findIndex((t) => t.id === current));
  const drop = useDrop(index, rail);
  return (
    <nav className={rail ? css['rail'] : css['nav']} aria-label="Main">
      {rail && <div className={css['title']}>{title}</div>}
      <div ref={setBar} className={css['bar']}>
        <div ref={drop} className={css['blob']} />
        {items.map((t) => (
          <Pressable
            key={t.id}
            className={css['tab']}
            aria-label={t.badge ? `${t.label}, ${typeof t.badge === 'number' ? `${t.badge} new` : 'new'}` : t.label}
            aria-current={t.id === current ? 'page' : undefined}
            onClick={(e) => {
              const icon = e.currentTarget.querySelector<HTMLElement>('[data-icon]');
              if (icon && t.id !== current) void move(icon).kick(GREET[t.icon] ?? { scale: 4 });
              onPick(t.id);
            }}
          >
            <span data-icon="" className={css['icon']}>
              <Icon name={t.icon} size={rail ? 25 : 27} stroke={2.2} />
            </span>
            {rail && <span>{t.label}</span>}
            {t.badge ? <span className={css['badge']} /> : null}
          </Pressable>
        ))}
      </div>
      <Pressable className={css['compose']} aria-label="New note" onClick={onCompose}>
        <Icon name="plus" size={rail ? 24 : 28} stroke={2.6} />
        {rail && <span>New note</span>}
      </Pressable>
      {rail && (
        <Pressable className={css['help']} onClick={onHelp}>
          Keyboard shortcuts
        </Pressable>
      )}
    </nav>
  );
}
