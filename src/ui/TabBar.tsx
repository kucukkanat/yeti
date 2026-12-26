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
export function TabBar({ items, current, onPick, onCompose }: { items: TabBarItem[]; current: string; onPick(id: string): void; onCompose(): void }) {
  const index = Math.max(0, items.findIndex((t) => t.id === current));
  return (
    <nav className={css['nav']} aria-label="Main">
      <div className={css['bar']}>
        <div className={css['blob']} style={{ transform: `translateX(${index * 100}%)` }} />
        {items.map((t) => (
          <Pressable
            key={t.id}
            className={css['tab']}
            aria-label={t.badge ? `${t.label}, ${typeof t.badge === 'number' ? `${t.badge} new` : 'new'}` : t.label}
            aria-current={t.id === current ? 'page' : undefined}
            onClick={() => onPick(t.id)}
          >
            <Icon name={t.icon} size={27} stroke={2.2} />
            {t.badge ? <span className={css['badge']} /> : null}
          </Pressable>
        ))}
      </div>
      <Pressable className={css['compose']} aria-label="New note" onClick={onCompose}>
        <Icon name="plus" size={28} stroke={2.6} />
      </Pressable>
    </nav>
  );
}
