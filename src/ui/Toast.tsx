import { useEffect, useState } from 'react';
import { createStore, useStore } from '../lib/store.ts';
import { Pressable } from './controls.tsx';
import css from './Toast.module.css';

interface ToastItem {
  n: number;
  text: string;
  action?: { label: string; run(): void };
  ms: number;
}
const current = createStore<ToastItem | null>(null);
let n = 0;

/** One short line at the bottom. A new one replaces the old one. */
export function toast(text: string, opts: { action?: ToastItem['action']; ms?: number } = {}) {
  current.set({ n: ++n, text, ms: opts.ms ?? (opts.action ? 5000 : Math.max(1900, text.length * 55)), ...(opts.action ? { action: opts.action } : {}) });
}
/** For catch handlers: our errors are written to be shown; anything else gets the fallback. */
export function toastError(e: unknown, fallback = 'That did not work. Try again.') {
  toast(e instanceof Error && /[.]$/.test(e.message) ? e.message : fallback);
}

export function Toaster() {
  const item = useStore(current);
  const [gone, setGone] = useState(0);
  useEffect(() => {
    if (!item) return;
    const t = setTimeout(() => setGone(item.n), item.ms);
    return () => clearTimeout(t);
  }, [item]);
  return (
    <div className={css['host']} role="status">
      {item && (
        <div className={css['toast']} data-gone={gone === item.n ? '' : undefined}>
          <span>{item.text}</span>
          {item.action && gone !== item.n && (
            <Pressable
              className={css['action']}
              onClick={() => {
                item.action?.run();
                setGone(item.n);
              }}
            >
              {item.action.label}
            </Pressable>
          )}
        </div>
      )}
    </div>
  );
}
