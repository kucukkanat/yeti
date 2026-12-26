export interface EventTemplate {
  kind: number;
  created_at: number;
  tags: string[][];
  content: string;
}
export interface UnsignedEvent extends EventTemplate {
  pubkey: string;
}
export interface NostrEvent extends UnsignedEvent {
  id: string;
  sig: string;
}
/** An unsigned event with an id, as carried inside a private message (NIP-59). */
export interface Rumor extends UnsignedEvent {
  id: string;
}
export type Filter = {
  ids?: string[];
  kinds?: number[];
  authors?: string[];
  since?: number;
  until?: number;
  limit?: number;
  search?: string;
  [tag: `#${string}`]: string[] | undefined;
};

export const Kind = {
  Profile: 0,
  Note: 1,
  Contacts: 3,
  Delete: 5,
  Repost: 6,
  Reaction: 7,
  Seal: 13,
  PrivateMessage: 14,
  GenericRepost: 16,
  PollVote: 1018,
  GiftWrap: 1059,
  Poll: 1068,
  Report: 1984,
  Mutes: 10000,
  Pins: 10001,
  RelayList: 10002,
  Bookmarks: 10003,
  DmRelays: 10050,
  MediaServers: 10063,
  BlossomAuth: 24242,
  FollowSet: 30000,
  Article: 30023,
  FollowPack: 39089,
} as const;

export const isReplaceable = (k: number) => k === 0 || k === 3 || (k >= 10000 && k < 20000);
export const isAddressable = (k: number) => k >= 30000 && k < 40000;
export const isEphemeral = (k: number) => k >= 20000 && k < 30000;

export const tagValue = (e: { tags: string[][] }, name: string) => e.tags.find((t) => t[0] === name)?.[1];
export const tagValues = (e: { tags: string[][] }, name: string) =>
  e.tags.flatMap((t) => (t[0] === name && t[1] ? [t[1]] : []));

/** kind:pubkey:identifier, the name of something that can be replaced (NIP-01). */
export const addressOf = (e: Pick<NostrEvent, 'kind' | 'pubkey' | 'tags'>) => `${e.kind}:${e.pubkey}:${tagValue(e, 'd') ?? ''}`;

/** The note a reaction is about: the last one it names (NIP-25). Older apps name the whole conversation. */
export const reactionTarget = (e: { tags: string[][] }) => e.tags.findLast((t) => t[0] === 'e' && isHex64(t[1]))?.[1];

const HEX64 = /^[0-9a-f]{64}$/;
export const isHex64 = (s: unknown): s is string => typeof s === 'string' && HEX64.test(s);

/** The same id is not enough: a relay can put a real id on something forged. */
export const sameEvent = (a: NostrEvent, b: NostrEvent) =>
  a === b ||
  (a.id === b.id && a.sig === b.sig && a.pubkey === b.pubkey && a.kind === b.kind && a.created_at === b.created_at && a.content === b.content &&
    JSON.stringify(a.tags) === JSON.stringify(b.tags));

/** Shape check for anything that arrives from a relay. Signature checks happen in the worker. */
export function isEventShape(e: unknown): e is NostrEvent {
  if (typeof e !== 'object' || e === null) return false;
  const v = e as Record<string, unknown>;
  return (
    isHex64(v['id']) &&
    isHex64(v['pubkey']) &&
    typeof v['sig'] === 'string' &&
    v['sig'].length === 128 &&
    Number.isInteger(v['kind']) &&
    Number.isInteger(v['created_at']) &&
    typeof v['content'] === 'string' &&
    Array.isArray(v['tags']) &&
    v['tags'].every((t) => Array.isArray(t) && t.every((x) => typeof x === 'string'))
  );
}
