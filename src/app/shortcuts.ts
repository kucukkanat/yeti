import { useEffect, useRef } from 'react';

export type ShortcutId = 'next' | 'previous' | 'pageDown' | 'pageUp' | 'open' | 'like' | 'reply';
export type Shortcuts = Partial<Record<ShortcutId, () => void>>;

/** What the keyboard can do, for the handler and for the sheet that explains it. Arrows and Space only count while nothing else wants them. */
export const KEYS: { id: ShortcutId | 'compose' | 'search' | 'back' | 'help'; keys: string[]; show: string[]; label: string; soft?: string[] }[] = [
  { id: 'next', keys: ['j'], soft: ['ArrowDown'], show: ['J', '↓'], label: 'Next note' },
  { id: 'previous', keys: ['k'], soft: ['ArrowUp'], show: ['K', '↑'], label: 'Previous note' },
  { id: 'open', keys: ['o'], soft: ['Enter'], show: ['O', 'Enter'], label: 'Open the note' },
  { id: 'like', keys: ['l'], show: ['L'], label: 'Like, or take it back' },
  { id: 'reply', keys: ['r'], show: ['R'], label: 'Reply' },
  { id: 'compose', keys: ['n'], show: ['N'], label: 'New note' },
  { id: 'search', keys: ['/'], show: ['/'], label: 'Search' },
  { id: 'back', keys: [], show: ['Esc'], label: 'Close or go back' },
  { id: 'help', keys: ['?'], show: ['?'], label: 'Show this list' },
];

const active: { current: Shortcuts }[] = [];

/** Offers keys while a screen is in use. The screen that came last wins. */
export function useShortcuts(map: Shortcuts, on: boolean) {
  const latest = useRef(map);
  useEffect(() => {
    latest.current = map;
  });
  useEffect(() => {
    if (!on) return;
    active.push(latest);
    return () => void active.splice(active.indexOf(latest), 1);
  }, [on]);
}

/** What a key press means, or null. `target` is what has the focus. */
export function readKey(e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>, target: Element | null, inPane: boolean): (typeof KEYS)[number]['id'] | 'pageDown' | 'pageUp' | null {
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  if (target?.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return null;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const hard = KEYS.find((k) => k.keys.includes(key));
  if (hard) return hard.id;
  // These have a meaning of their own inside a list, a menu or an open screen next to the feed.
  if (inPane || target?.closest('[role="menu"], [role="listbox"], [role="dialog"], video')) return null;
  if ((key === 'Enter' || key === ' ') && target?.closest('a, button, [role="switch"], summary')) return null;
  if (key === 'PageDown' || (key === ' ' && !e.shiftKey)) return 'pageDown';
  if (key === 'PageUp' || key === ' ') return 'pageUp';
  return KEYS.find((k) => k.soft?.includes(key))?.id ?? null;
}
/** Runs it on the screen in use. False when no screen offers it. */
export function runShortcut(id: ShortcutId): boolean {
  const run = active.findLast((a) => a.current[id])?.current[id];
  run?.();
  return !!run;
}
