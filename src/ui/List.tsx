import type { ReactNode } from 'react';
import { Link, Pressable } from './controls.tsx';
import css from './List.module.css';
import { Mascot, type MascotPose } from './Mascot.tsx';

export const Heading = ({ children }: { children: ReactNode }) => <h2 className={css['heading']}>{children}</h2>;

/** Holds Rows: a white card in one-at-a-time mode, a plain ruled list in perched mode. */
export const Group = ({ children }: { children: ReactNode }) => <div className={css['group']}>{children}</div>;

interface RowProps {
  /** Avatar or icon. */
  start?: ReactNode;
  title: ReactNode;
  sub?: ReactNode;
  /** Time, badge or button. Buttons need a row without `to` and `onClick`. */
  end?: ReactNode;
  to?: string;
  onClick?: () => void;
  /** Keep the second line to one line. */
  clip?: boolean;
  danger?: boolean;
  align?: 'center' | 'top';
}
export function Row({ start, title, sub, end, to, onClick, clip, danger, align }: RowProps) {
  const className = [css['row'], clip && css['clip'], danger && css['danger'], align === 'top' && css['top']].filter(Boolean).join(' ');
  const inner = (
    <>
      {start}
      <span className={css['main']}>
        <span className={css['title']}>{title}</span>
        {sub !== undefined && <span className={css['sub']}>{sub}</span>}
      </span>
      {end !== undefined && <span className={css['end']}>{end}</span>}
    </>
  );
  if (to) return <Link to={to} className={className} {...(onClick ? { onClick } : {})}>{inner}</Link>;
  if (onClick) return <Pressable className={className} onClick={onClick}>{inner}</Pressable>;
  return <div className={className}>{inner}</div>;
}
export const Dot = ({ label = 'Unread' }: { label?: string }) => <span className={css['dot']} role="img" aria-label={label} />;
/** Quiet explanatory line under a list. */
export const Footnote = ({ children }: { children: ReactNode }) => <p className={css['note']}>{children}</p>;
export const Spinner = ({ label = 'Loading' }: { label?: string }) => <div className={css['spinner']} role="status" aria-label={label} />;

export function EmptyState({ pose = 'idle', title, children, action }: { pose?: MascotPose; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className={css['empty']}>
      <Mascot pose={pose} size={150} />
      <h2>{title}</h2>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}
