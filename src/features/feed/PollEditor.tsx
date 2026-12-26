import { Button, IconButton, Pressable, Switch, TextField } from '@/ui';
import css from './compose.module.css';

export interface PollForm {
  options: string[];
  multiple: boolean;
  days: number;
}
const MOST = 8;
const DAYS = [1, 3, 7];

export const newPoll = (): PollForm => ({ options: ['', ''], multiple: false, days: 1 });
/** True while it cannot be posted: two different choices are the least. */
export function pollProblem(p: PollForm): boolean {
  const filled = p.options.map((o) => o.trim()).filter(Boolean);
  return filled.length < 2 || new Set(filled).size < filled.length;
}

export function PollEditor({ poll, busy, onChange }: { poll: PollForm; busy: boolean; onChange(p: PollForm): void }) {
  return (
    <div className={css['extra']} role="group" aria-label="Poll">
      {poll.options.map((o, i) => (
        <div key={i} className={css['choice']}>
          <TextField aria-label={`Choice ${i + 1}`} placeholder={`Choice ${i + 1}`} maxLength={100} value={o} readOnly={busy} onChange={(e) => onChange({ ...poll, options: poll.options.map((x, j) => (j === i ? e.target.value : x)) })} />
          {poll.options.length > 2 && <IconButton icon="close" size={18} label={`Remove choice ${i + 1}`} disabled={busy} onClick={() => onChange({ ...poll, options: poll.options.filter((_, j) => j !== i) })} />}
        </div>
      ))}
      {poll.options.length < MOST && (
        <Button look="soft" disabled={busy} style={{ justifySelf: 'start' }} onClick={() => onChange({ ...poll, options: [...poll.options, ''] })}>
          Add a choice
        </Button>
      )}
      <div className={css['setting']}>
        More than one answer
        <Switch label="More than one answer" checked={poll.multiple} disabled={busy} onChange={(multiple) => onChange({ ...poll, multiple })} />
      </div>
      <div className={css['setting']}>
        Open for
        <span className={css['days']} role="radiogroup" aria-label="Open for">
          {DAYS.map((d) => (
            <Pressable key={d} role="radio" aria-checked={poll.days === d} disabled={busy} onClick={() => onChange({ ...poll, days: d })}>
              {d === 1 ? '1 day' : `${d} days`}
            </Pressable>
          ))}
        </span>
      </div>
    </div>
  );
}
