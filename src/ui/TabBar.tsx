import { Icon } from './Icon.tsx';
import type { IconName } from './icons.ts';
import { Pressable } from './controls.tsx';
import css from './TabBar.module.css';

export interface TabBarItem {
  id: string;
  label: string;
  icon: IconName;
  /** Unread count, or true for just a dot. */
  badge?: number | boolean;
}
/** At the bottom on phones. With `rail` a column at the side, with words. */
export function TabBar({ items, current, rail = false, title, onPick, onCompose, onHelp }: { items: TabBarItem[]; current: string; rail?: boolean; title?: string; onPick(id: string): void; onCompose(): void; onHelp?(): void }) {
  const index = Math.max(0, items.findIndex((t) => t.id === current));
  return (
    <nav className={rail ? css['rail'] : css['nav']} aria-label="Main">
      {rail && <div className={css['title']}>{title}</div>}
      <div className={css['bar']}>
        <div className={css['blob']} style={{ transform: `translate${rail ? 'Y' : 'X'}(${index * 100}%)` }} />
        {items.map((t) => (
          <Pressable
            key={t.id}
            className={css['tab']}
            aria-label={t.badge ? `${t.label}, ${typeof t.badge === 'number' ? `${t.badge} new` : 'new'}` : t.label}
            aria-current={t.id === current ? 'page' : undefined}
            onClick={() => onPick(t.id)}
          >
            <Icon name={t.icon} size={rail ? 25 : 27} stroke={2.2} />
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
