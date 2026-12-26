import { cleanLine } from './profile.ts';
import type { NostrEvent } from './types.ts';
import { Kind, tagValue, tagValues } from './types.ts';

export interface Poll {
  options: { id: string; label: string }[];
  multiple: boolean;
  /** Seconds. Missing when it stays open. */
  endsAt?: number;
  /** Where the votes are. Written by a stranger. */
  relays: string[];
}
export interface Tally {
  /** Votes by option id. */
  counts: Map<string, number>;
  people: number;
  /** What the given person chose. */
  mine: string[];
}
const MOST = 20;

/** NIP-88. Null when it is not a poll, or one without choices. */
export function readPoll(e: Pick<NostrEvent, 'kind' | 'tags'>): Poll | null {
  if (e.kind !== Kind.Poll) return null;
  const options = new Map<string, string>();
  for (const [name, id, label] of e.tags) if (name === 'option' && id && !options.has(id) && options.size < MOST) options.set(id, cleanLine(label, 140) || id.slice(0, 20));
  if (!options.size) return null;
  const endsAt = Number(tagValue(e, 'endsAt'));
  return {
    options: [...options].map(([id, label]) => ({ id, label })),
    multiple: tagValue(e, 'polltype') === 'multiplechoice',
    ...(Number.isFinite(endsAt) && endsAt > 0 ? { endsAt } : {}),
    relays: tagValues(e, 'relay'),
  };
}

/** One vote per person, the latest that was in time. */
export function tally(poll: Poll, votes: NostrEvent[], me: string | null): Tally {
  const latest = new Map<string, NostrEvent>();
  for (const v of votes) {
    if (v.kind !== Kind.PollVote || (poll.endsAt && v.created_at > poll.endsAt)) continue;
    const old = latest.get(v.pubkey);
    if (!old || v.created_at > old.created_at || (v.created_at === old.created_at && v.id < old.id)) latest.set(v.pubkey, v);
  }
  const known = new Set(poll.options.map((o) => o.id));
  const counts = new Map<string, number>();
  let people = 0;
  let mine: string[] = [];
  for (const [who, v] of latest) {
    const chosen = [...new Set(tagValues(v, 'response'))].filter((o) => known.has(o)).slice(0, poll.multiple ? undefined : 1);
    if (!chosen.length) continue;
    people++;
    for (const o of chosen) counts.set(o, (counts.get(o) ?? 0) + 1);
    if (who === me) mine = chosen;
  }
  return { counts, people, mine };
}
