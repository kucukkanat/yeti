import { naddr, nevent, npub, parseEntity } from '../nostr/entities.ts';
import type { NostrEvent } from '../nostr/types.ts';

type NoteRef = Pick<NostrEvent, 'id'> & Partial<Pick<NostrEvent, 'pubkey'>>;
const query = (q: Record<string, string | undefined>) => {
  const s = new URLSearchParams(Object.entries(q).filter((x): x is [string, string] => !!x[1])).toString();
  return s ? `?${s}` : '';
};

/**
 * Every address in the app. Features link to each other through these and never import each other.
 * Changing a path here means changing it in the owning feature's index.ts.
 */
export const links = {
  home: '/',
  discover: '/discover',
  messages: '/messages',
  activity: '/activity',
  you: '/you',
  note: (n: NoteRef, relays: string[] = []) => `/n/${nevent(n.id, relays, n.pubkey)}`,
  compose: (o: { reply?: NoteRef; quote?: NoteRef; text?: string } = {}) =>
    `/compose${query({ reply: o.reply && nevent(o.reply.id, [], o.reply.pubkey), quote: o.quote && nevent(o.quote.id, [], o.quote.pubkey), text: o.text })}`,
  profile: (pubkey: string) => `/p/${npub(pubkey)}`,
  topic: (tag: string) => `/t/${encodeURIComponent(tag.toLowerCase())}`,
  pack: (pubkey: string, identifier: string) => `/pack/${naddr(39089, pubkey, identifier)}`,
  article: (e: { pubkey: string; identifier: string }, relays: string[] = []) => `/a/${naddr(30023, e.pubkey, e.identifier, relays)}`,
  articles: '/articles',
  articlesBy: (pubkey: string) => `/p/${npub(pubkey)}/articles`,
  following: (pubkey: string) => `/p/${npub(pubkey)}/following`,
  followers: (pubkey: string) => `/p/${npub(pubkey)}/followers`,
  /** Who liked and reposted a note. */
  reactions: (n: NoteRef) => `/n/${nevent(n.id, [], n.pubkey)}/reactions`,
  saved: '/saved',
  lists: '/lists',
  list: (pubkey: string, identifier: string) => `/lists/${naddr(30000, pubkey, identifier)}`,
  muted: '/settings/muted',
  search: (q = '') => `/search${query({ q })}`,
  chat: (pubkey: string) => `/messages/${npub(pubkey)}`,
  newChat: '/messages/new',
  welcome: '/welcome',
  signIn: '/sign-in',
  editProfile: '/you/edit',
  backup: '/you/backup',
  settings: '/settings',
  connections: '/settings/connections',
} as const;

/** Where a nostr: link or a pasted id leads, or null if it is not something the app can show. */
export function pathForEntity(input: string): string | null {
  const e = parseEntity(input);
  if (!e) return null;
  if (e.type === 'profile') return links.profile(e.pubkey);
  if (e.type === 'event') return links.note({ id: e.id, ...(e.author ? { pubkey: e.author } : {}) }, e.relays);
  if (e.kind === 39089) return links.pack(e.pubkey, e.identifier);
  if (e.kind === 30023) return links.article(e, e.relays);
  return e.kind === 30000 ? links.list(e.pubkey, e.identifier) : null;
}
