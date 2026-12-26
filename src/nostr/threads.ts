import { byNewest } from './event-store.ts';
import type { NostrEvent } from './types.ts';
import { isHex64, tagValues } from './types.ts';

export interface ThreadRef {
  id: string;
  relay?: string;
  author?: string;
}
export interface ThreadRefs {
  root?: ThreadRef;
  parent?: ThreadRef;
}

/** NIP-10: marked tags when present, otherwise the older positional convention. */
export function threadRefs(e: NostrEvent): ThreadRefs {
  if (e.kind !== 1) return {};
  const tags = e.tags.filter((t) => t[0] === 'e' && isHex64(t[1]));
  const ref = (t: string[] | undefined): ThreadRef | undefined =>
    t && { id: t[1]!, ...(t[2] ? { relay: t[2] } : {}), ...(isHex64(t[4]) ? { author: t[4] } : {}) };
  const root = tags.find((t) => t[3] === 'root');
  const reply = tags.find((t) => t[3] === 'reply');
  if (root || reply) {
    const r = ref(root ?? reply)!;
    return { root: r, parent: ref(reply ?? root)! };
  }
  // Quotes carry a "mention" marker and are not replies.
  const plain = tags.filter((t) => t[3] !== 'mention');
  if (!plain.length) return {};
  return { root: ref(plain[0])!, parent: ref(plain[plain.length - 1])! };
}
export const isReply = (e: NostrEvent) => threadRefs(e).parent !== undefined;

/** Everyone tagged is told. Some conversations carry hundreds of strangers along. */
const MOST_PEOPLE = 30;

/**
 * Tags for a reply to `parent`, following NIP-10: root, reply, and the people already in the conversation. Where there
 * are too many, those who matter most stay: who is answered, who started it and who the reply names.
 */
export function replyTags(parent: NostrEvent, hint: (id: string) => string | undefined = () => undefined, who: { root?: string | undefined; named?: string[] } = {}): string[][] {
  const refs = threadRefs(parent);
  const root = refs.root;
  const parentHint = hint(parent.id) ?? '';
  const tags: string[][] = root
    ? [
        ['e', root.id, root.relay ?? hint(root.id) ?? '', 'root', ...(root.author ? [root.author] : [])],
        ['e', parent.id, parentHint, 'reply', parent.pubkey],
      ]
    : [['e', parent.id, parentHint, 'root', parent.pubkey]];
  const first = [parent.pubkey, ...[who.root ?? root?.author].filter(isHex64), ...(who.named ?? [])];
  const people = new Set([...first, ...tagValues(parent, 'p').filter(isHex64)]);
  for (const p of [...people].slice(0, Math.max(MOST_PEOPLE, new Set(first).size))) tags.push(['p', p]);
  return tags;
}

export interface ThreadReply {
  event: NostrEvent;
  /** 0 for direct replies to the root. */
  depth: number;
  parentId: string;
}

/** Depth-first order, oldest first among siblings, so conversations read top to bottom. */
export function buildThread(rootId: string, events: NostrEvent[]): ThreadReply[] {
  const known = new Set(events.map((e) => e.id));
  const children = new Map<string, NostrEvent[]>();
  for (const e of [...events].sort(byNewest).reverse()) {
    if (e.id === rootId) continue;
    const parent = threadRefs(e).parent?.id;
    if (!parent) continue;
    // Replies whose parent is missing or deleted hang off the root rather than vanish.
    const at = parent === rootId || known.has(parent) ? parent : rootId;
    const l = children.get(at);
    if (l) l.push(e);
    else children.set(at, [e]);
  }
  const out: ThreadReply[] = [];
  const seen = new Set<string>([rootId]);
  const stack = (children.get(rootId) ?? []).map((event) => ({ event, depth: 0, parentId: rootId })).reverse();
  while (stack.length) {
    const r = stack.pop()!;
    if (seen.has(r.event.id)) continue;
    seen.add(r.event.id);
    out.push(r);
    const kids = children.get(r.event.id) ?? [];
    for (let i = kids.length - 1; i >= 0; i--) stack.push({ event: kids[i]!, depth: r.depth + 1, parentId: r.event.id });
  }
  return out;
}
