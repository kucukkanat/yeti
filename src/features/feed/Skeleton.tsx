import type { FeedMode } from '@/ui';
import css from './home.module.css';

/** Shapes of what is about to arrive, in the same places, so nothing jumps. */
export function Skeleton({ mode }: { mode: FeedMode }) {
  const bar = (width: string, height: number, key?: number) => <i key={key} style={{ width, height }} />;
  if (mode === 'deck')
    return (
      <div className={css['ghostCard']} role="status" aria-label="Loading">
        <div className={css['ghostHead']}>
          <b />
          <span>
            {bar('130px', 16)}
            {bar('50px', 12)}
          </span>
        </div>
        <div className={css['ghostText']}>{['86%', '94%', '70%', '52%'].map((w, i) => bar(w, 34, i))}</div>
      </div>
    );
  return (
    <div className={css['ghostList']} role="status" aria-label="Loading">
      <div className={css['ghostTop']}>Following</div>
      {[0, 1, 2, 3, 4].map((n) => (
        <div key={n} className={css['ghostRow']}>
          <b />
          <span>{['40%', '95%', '80%', n % 2 ? '60%' : '30%'].map((w, i) => bar(w, 14, i))}</span>
        </div>
      ))}
    </div>
  );
}
