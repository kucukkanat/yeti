import { nav } from '@/app';
import { STORAGE_PREFIX } from '@/config';
import { play } from '@/ui';
import { Sitting } from './late';

const KEY = `${STORAGE_PREFIX}:late`;

/** He looks in when it is late and the feed goes on and on. Once a night. */
export function watchLate(): () => void {
  const read = () => {
    try {
      return localStorage.getItem(KEY) ?? undefined;
    } catch {
      return undefined;
    }
  };
  const sitting = new Sitting(read());
  let busy = false;
  let last = 0;
  const seen = () => {
    const now = Date.now();
    if (busy || now - last < 5000) return;
    const { tab, stack } = nav.state.get();
    if (tab !== 'home' || stack.some((e) => e.path === '/compose')) return;
    last = now;
    const n = sitting.seen(now);
    if (!n) return;
    busy = true;
    void play({ id: 'night', words: 'It is late. The notes will still be here tomorrow.' }).then((shown) => {
      busy = false;
      if (!shown) return;
      sitting.tell(n);
      try {
        localStorage.setItem(KEY, n);
      } catch {
        // Then he may come again after a restart.
      }
    });
  };
  const signs = ['pointerdown', 'wheel', 'keydown'] as const;
  const o = { capture: true, passive: true };
  signs.forEach((s) => addEventListener(s, seen, o));
  return () => signs.forEach((s) => removeEventListener(s, seen, o));
}
