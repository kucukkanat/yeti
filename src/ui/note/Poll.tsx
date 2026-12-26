import { useMemo, useState } from 'react';
import { nowSeconds } from '../../lib/time.ts';
import { useEvents, useMe } from '../../nostr/hooks.ts';
import { client } from '../../nostr/instance.ts';
import { readPoll, tally, type Poll } from '../../nostr/polls.ts';
import type { NostrEvent } from '../../nostr/types.ts';
import { Kind } from '../../nostr/types.ts';
import { Button, Pressable } from '../controls.tsx';
import { Icon } from '../Icon.tsx';
import { haptic } from '../motion/index.ts';
import { askToJoin, toastError } from '../Toast.tsx';
import css from './Poll.module.css';

/** The choices of a poll, or how they did. Draws nothing for other notes. */
export function PollBox({ note }: { note: NostrEvent }) {
  const poll = useMemo(() => readPoll(note), [note]);
  return poll && <Choices note={note} poll={poll} />;
}

const left = (seconds: number) => {
  const [n, unit] = seconds < 3600 ? [Math.max(1, Math.round(seconds / 60)), 'minute'] : seconds < 86400 ? [Math.round(seconds / 3600), 'hour'] : [Math.round(seconds / 86400), 'day'];
  return `${n} ${unit}${n === 1 ? '' : 's'} left`;
};

function Choices({ note, poll }: { note: NostrEvent; poll: Poll }) {
  const me = useMe();
  const { events } = useEvents({ kinds: [Kind.PollVote], '#e': [note.id] }, poll.relays);
  const { counts, people, mine } = useMemo(() => tally(poll, events, me), [poll, events, me]);
  const [picked, setPicked] = useState<string[]>([]);
  const [look, setLook] = useState(false);
  const [sending, setSending] = useState(false);
  const [now] = useState(nowSeconds);
  const over = !!poll.endsAt && poll.endsAt <= now;
  const results = over || look || mine.length > 0;
  const chosen = mine.length ? mine : picked;

  const pick = (id: string) => {
    if (!client.session.account) return askToJoin();
    haptic();
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : poll.multiple ? [...p, id] : [id]));
  };
  const vote = () => {
    setSending(true);
    haptic('success');
    client.actions
      .vote(note, picked)
      .catch(toastError)
      .finally(() => setSending(false));
  };
  return (
    <div className={css['poll']} role={results ? undefined : poll.multiple ? 'group' : 'radiogroup'} aria-label="Poll" data-poll="" onClick={(e) => e.stopPropagation()}>
      {poll.options.map((o) => {
        const on = chosen.includes(o.id);
        if (!results)
          return (
            <Pressable key={o.id} role={poll.multiple ? 'checkbox' : 'radio'} aria-checked={on} disabled={sending} className={css['option']} data-on={on ? '' : undefined} onClick={() => pick(o.id)}>
              <span className={css['label']}>{o.label}</span>
              {on && <Icon name="check" size={18} stroke={2.6} />}
            </Pressable>
          );
        const share = people ? (counts.get(o.id) ?? 0) / people : 0;
        return (
          <div key={o.id} className={css['option']}>
            <span className={css['bar']} style={{ transform: `scaleX(${share})` }} />
            <span className={css['label']}>{o.label}</span>
            {mine.includes(o.id) && <Icon name="check" size={18} stroke={2.6} />}
            <span className={css['share']}>{Math.round(share * 100)}%</span>
          </div>
        );
      })}
      <div className={css['foot']}>
        {!results && picked.length > 0 && (
          <Button disabled={sending} onClick={vote}>
            Vote
          </Button>
        )}
        {results && <span>{people === 1 ? '1 vote' : `${people} votes`}</span>}
        <span>{over ? 'Closed' : poll.endsAt ? left(poll.endsAt - now) : 'Open'}</span>
        {poll.multiple && !results && <span>Choose any</span>}
        {!over && !mine.length && (
          <Pressable className={css['plain']} onClick={() => setLook(!look)}>
            {look ? 'Back to voting' : 'Show results'}
          </Pressable>
        )}
      </div>
    </div>
  );
}
