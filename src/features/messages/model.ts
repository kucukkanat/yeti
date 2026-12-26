import type { Rumor } from '@/nostr';
import { isHex64, tagValues } from '@/nostr/types';

/** A decrypted message. `content` and `tags` are named as in an event so parseContent can read it. */
export interface Message {
  id: string;
  from: string;
  /** When it was written, never much later than when it arrived. Used for order. */
  at: number;
  /** The time inside the message. Kept because a second attempt must produce the same id. */
  ts: number;
  kind: number;
  content: string;
  tags: string[][];
  /** The envelope it came in. */
  wrap?: string;
  /** Only on messages written on this device. */
  state?: 'sending' | 'sent' | 'failed';
  /** How it is going for each person it goes to. The owner's own copy is not listed, except in notes to self. */
  to?: Record<string, Sent>;
  /** When the envelopes were made, in seconds. */
  packed?: number;
}
export interface Sent {
  /** 'closed': this person has nowhere to receive messages. */
  state: 'sending' | 'sent' | 'failed' | 'closed';
  /** Envelope id. */
  wrap?: string;
}
/** People who did not get a message that others in the group did get. */
export const missedBy = (m: Message): string[] =>
  m.state === 'sent' ? Object.entries(m.to ?? {}).flatMap(([p, t]) => (t.state === 'failed' || t.state === 'closed' ? [p] : [])) : [];
export interface Marks {
  readAt?: number;
  /** Everything up to here was deleted by the owner. */
  clearedAt?: number;
  accepted?: boolean;
}
export interface Conversation extends Marks {
  /** The other people, sorted and joined with commas. The owner's own pubkey for notes to self. */
  key: string;
  people: string[];
  /** Oldest first. */
  messages: Message[];
}

export const TEXT = 14;
export const FILE = 15;
const MAX_PEOPLE = 10;

export const keyFor = (people: string[]) => [...new Set(people)].sort().join(',');

/** Whose conversation a message belongs to, or null when it is not something the app shows. */
export function conversationKey(rumor: Pick<Rumor, 'kind' | 'pubkey' | 'tags'>, me: string): string | null {
  if (rumor.kind !== TEXT && rumor.kind !== FILE) return null;
  const others = new Set([rumor.pubkey, ...tagValues(rumor, 'p').filter(isHex64)]);
  others.delete(me);
  if (others.size > MAX_PEOPLE) return null;
  return others.size ? keyFor([...others]) : me;
}

const order = (a: Message, b: Message) => a.at - b.at || a.ts - b.ts || (a.id < b.id ? -1 : 1);

/** Adds or updates messages by id. Later lists win, except that what is known about delivery is kept. */
export function mergeMessages(old: Message[], next: Message[]): Message[] {
  const byId = new Map(old.map((m) => [m.id, m]));
  for (const m of next) byId.set(m.id, { ...byId.get(m.id), ...m });
  return [...byId.values()].sort(order);
}

/** Incoming messages after the last one read. Writing back counts as having read. */
export function unreadCount(c: Conversation, me: string, baseline: number): number {
  let n = 0;
  const from = Math.max(c.readAt ?? 0, baseline);
  for (let i = c.messages.length - 1; i >= 0; i--) {
    const m = c.messages[i]!;
    if (m.at <= from || m.from === me) break;
    n++;
  }
  return n;
}

/** Someone unknown wrote first, and the owner has neither answered nor accepted. */
export const isRequest = (c: Conversation, me: string, follows: (pubkey: string) => boolean) =>
  c.key !== me && !c.accepted && !c.messages.some((m) => m.from === me) && !c.messages.some((m) => follows(m.from));

export interface Sorted {
  chats: Conversation[];
  requests: Conversation[];
}
/** Newest first, without muted people and empty conversations. */
export function sortConversations(all: Iterable<Conversation>, me: string, follows: (p: string) => boolean, muted: (p: string) => boolean): Sorted {
  const out: Sorted = { chats: [], requests: [] };
  for (const c of all) {
    if (!c.messages.length || (c.people.length === 1 && muted(c.people[0]!))) continue;
    (isRequest(c, me, follows) ? out.requests : out.chats).push(c);
  }
  const last = (c: Conversation) => c.messages.at(-1)!.at;
  const newest = (a: Conversation, b: Conversation) => last(b) - last(a) || (a.key < b.key ? -1 : 1);
  out.chats.sort(newest);
  out.requests.sort(newest);
  return out;
}

export const MAX_BYTES = 30000;
/** Encrypted twice, a message grows; past this size the outer envelope no longer fits the format. */
export const tooLong = (text: string) => new TextEncoder().encode(JSON.stringify(text)).length > MAX_BYTES;

/** The id a message will have once wrapped, worked out here so the bubble can appear at once (NIP-01). */
export async function rumorId(r: { pubkey: string; created_at: number; kind: number; tags: string[][]; content: string }): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify([0, r.pubkey, r.created_at, r.kind, r.tags, r.content]));
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
}
