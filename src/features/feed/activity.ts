import { Kind, reactionTarget, tagValue, tagValues, type NostrEvent } from '@/nostr/types';
import { parseEntity } from '@/nostr/entities';
import { readReaction, type Reaction } from '@/nostr/reactions';
import { isReply, threadRefs } from '@/nostr/threads';

export type Happening = 'reply' | 'also' | 'mention' | 'quote' | 'like' | 'repost' | 'follow';
export interface Entry {
  key: string;
  what: Happening;
  /** Who did it, latest first. Likes and reposts of one note are gathered in one entry. */
  people: string[];
  at: number;
  /** Opens this. Missing for follows. */
  note?: { id: string; pubkey?: string };
  /** Whose words to show. Missing while the note is still on its way. */
  words?: NostrEvent;
  /** The latest emoji among the reactions gathered here. Missing when all are hearts. */
  emoji?: Reaction;
  /** The note it is about is itself a reply. */
  onReply?: boolean;
}
export interface ActivityContext {
  me: string;
  get(id: string): NostrEvent | undefined;
  muted(pubkey: string): boolean;
  /** Hidden for what it says: a muted word, topic or conversation. */
  hidden?(e: NostrEvent): boolean;
}

const mentions = (content: string, me: string) => {
  for (const m of content.matchAll(/(?:nostr:)?(?:npub|nprofile)1[02-9ac-hj-np-z]{20,}/gi)) {
    const e = parseEntity(m[0]);
    if (e?.type === 'profile' && e.pubkey === me) return true;
  }
  return false;
};

/** What a note that tags me means to me. */
export function meaning(e: NostrEvent, { me, get }: Pick<ActivityContext, 'me' | 'get'>): Happening {
  const parent = threadRefs(e).parent;
  if (parent && (get(parent.id)?.pubkey ?? parent.author) === me) return 'reply';
  if (e.tags.some((t) => t[0] === 'q' && (t[3] === me || get(t[1] ?? '')?.pubkey === me))) return 'quote';
  if (mentions(e.content, me)) return 'mention';
  return parent ? 'also' : 'mention';
}

/** Turns events that tag me into a list to read, latest first. */
export function buildActivity(events: NostrEvent[], followers: Record<string, number>, ctx: ActivityContext): Entry[] {
  const { me, get, muted } = ctx;
  const out: Entry[] = [];
  const groups = new Map<string, Entry>();
  for (const e of [...events].sort((a, b) => b.created_at - a.created_at)) {
    if (e.pubkey === me || muted(e.pubkey) || ctx.hidden?.(e)) continue;
    if (e.kind === Kind.Note) {
      out.push({ key: e.id, what: meaning(e, ctx), people: [e.pubkey], at: e.created_at, note: e, words: e });
      continue;
    }
    const like = e.kind === Kind.Reaction;
    if (like ? e.content === '-' : e.kind !== Kind.Repost && e.kind !== Kind.GenericRepost) continue;
    const id = like ? reactionTarget(e) : tagValue(e, 'e');
    if (!id) continue;
    const target = get(id);
    // Reactions tag everyone in the conversation; only those to my own notes are for me.
    if (target ? target.pubkey !== me : tagValues(e, 'p').at(-1) !== me) continue;
    const key = `${like ? 'like' : 'repost'}:${id}`;
    const g = groups.get(key);
    const emoji = like ? readReaction(e) : null;
    if (g) {
      if (emoji && !g.emoji) g.emoji = emoji;
      if (!g.people.includes(e.pubkey)) g.people.push(e.pubkey);
      continue;
    }
    const entry: Entry = { key, what: like ? 'like' : 'repost', people: [e.pubkey], at: e.created_at, note: { id, pubkey: me }, ...(emoji ? { emoji } : {}), ...(target ? { words: target, onReply: isReply(target) } : {}) };
    groups.set(key, entry);
    out.push(entry);
  }
  for (const [pubkey, at] of Object.entries(followers)) if (!muted(pubkey) && pubkey !== me) out.push({ key: `follow:${pubkey}`, what: 'follow', people: [pubkey], at });
  return out.sort((a, b) => b.at - a.at || (a.key < b.key ? -1 : 1));
}

/**
 * Follow lists are published whole, so one that names me does not say when that happened. Apps add new
 * people at the end: only then is it news, dated by the list.
 */
export function followedSince(list: NostrEvent, me: string): number | undefined {
  const people = tagValues(list, 'p');
  const i = people.lastIndexOf(me);
  return i >= 0 && i >= people.length - 4 ? list.created_at : undefined;
}

export const unreadCount = (entries: Entry[], seenAt: number) => entries.filter((e) => e.at > seenAt).length;
