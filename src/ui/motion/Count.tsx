import { useLayoutEffect, useRef } from 'react';
import { move } from './move.ts';
import { calm } from './spring.ts';

const compact = (n: number) => (n < 1000 ? String(n) : `${(n / 1000).toFixed(n < 10000 ? 1 : 0)}k`);

/** A number that rolls when it goes up or down by one. Bigger jumps are data arriving, not something to watch. */
export function Count({ value }: { value: number }) {
  const now = useRef<HTMLSpanElement>(null);
  const before = useRef(value);
  useLayoutEffect(() => {
    const el = now.current;
    const old = before.current;
    before.current = value;
    if (!el || Math.abs(value - old) !== 1 || compact(old) === compact(value) || calm()) return;
    const up = value > old;
    const ghost = document.createElement('span');
    ghost.textContent = compact(old);
    ghost.setAttribute('aria-hidden', 'true');
    ghost.style.cssText = 'position:absolute;left:0;top:0';
    el.parentElement!.append(ghost);
    const h = el.offsetHeight || 20;
    void move(el).set({ y: up ? h : -h }).to({ y: 0 }, { spring: 'bouncy' });
    void move(ghost).to({ y: up ? -h : h, opacity: 0 }, { spring: 'snappy' }).then(() => ghost.remove());
    return () => ghost.remove();
  }, [value]);
  return (
    <span style={{ position: 'relative', display: 'inline-block', overflow: 'clip', overflowClipMargin: '1px' }}>
      <span ref={now} style={{ display: 'inline-block' }}>
        {compact(value)}
      </span>
    </span>
  );
}
