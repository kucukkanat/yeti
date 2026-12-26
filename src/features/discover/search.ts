import { RANKED_SEARCH } from '@/config';
import type { Filter, NostrClient, NostrEvent, Entity } from '@/nostr';
import { isReply, Kind, parseContent, parseEntity, parseProfile } from '@/nostr';

export type Query =
  | { type: 'empty' }
  /** An account key or a signer link. Must never leave the device. */
  | { type: 'secret' }
  /** A pasted id. Can be opened at once. */
  | { type: 'entity'; entity: Entity }
  /** name@domain (NIP-05). Has to be looked up; the words are searched as well. */
  | { type: 'address'; address: string; text: string }
  | { type: 'topic'; tag: string }
  | { type: 'text'; text: string };

const ADDRESS = /^@?(?:([a-z0-9._+-]+)@)?((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9])$/i;

export function readQuery(input: string): Query {
  const q = input.trim().slice(0, 1500);
  if (!q) return { type: 'empty' };
  if (/(nsec|ncryptsec)1[02-9ac-hj-np-z]{6,}|^(bunker|nostrconnect):/i.test(q)) return { type: 'secret' };
  // Links to other clients end in the same ids.
  const id = /^https?:\/\/\S*?((?:npub|nprofile|note|nevent|naddr)1[02-9ac-hj-np-z]{20,})/i.exec(q)?.[1] ?? q;
  const entity = parseEntity(id);
  if (entity) return { type: 'entity', entity };
  const topic = /^#([\p{L}\p{N}_]+)$/u.exec(q)?.[1];
  if (topic) return { type: 'topic', tag: topic.toLowerCase() };
  const text = q.replace(/^[#@]+/, '').slice(0, 100);
  const a = ADDRESS.exec(q);
  if (a) return { type: 'address', address: `${(a[1] ?? '_').toLowerCase()}@${a[2]!.toLowerCase()}`, text: a[1] ?? a[2]!.split('.')[0]! };
  return { type: 'text', text };
}

/** Same letters with or without accents and capitals. */
export const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\u0131/g, 'i')
    .trim();
const words = (q: string) => fold(q).split(/[\s,]+/).filter(Boolean);

/** 0 when the person does not match. Names count most, then the address, then what they say about themselves. */
export function scorePerson(e: NostrEvent, q: string): number {
  const p = parseProfile(e.pubkey, e);
  let handle = '';
  try {
    const raw = (JSON.parse(e.content) as { name?: unknown }).name;
    if (typeof raw === 'string') handle = fold(raw);
  } catch {
    // Only the parts parseProfile could read count.
  }
  const names = [p.named ? fold(p.name) : '', handle].filter(Boolean);
  const address = fold(p.address ?? '');
  const about = fold(p.about);
  const whole = fold(q);
  let score = names.includes(whole) ? 100 : names.some((n) => n.startsWith(whole)) ? 70 : 0;
  let hits = 0;
  for (const w of words(q)) {
    const s = names.some((n) => n.split(/[\s._-]+/).some((x) => x.startsWith(w))) ? 40 : names.some((n) => n.includes(w)) ? 20 : address.includes(w) ? 15 : about.includes(w) ? 4 : 0;
    if (!s) return 0;
    hits += s;
  }
  score += hits;
  return score;
}
export const matchesText = (e: NostrEvent, q: string) => {
  const text = fold(e.content);
  return words(q).every((w) => text.includes(w));
};

export interface Found {
  people: string[];
  notes: NostrEvent[];
}
/** How many notes of one person a page of results may hold. */
const PER_AUTHOR = 3;

/**
 * Names are free: famous ones have dozens of copies. What cannot be copied is an address that its website confirms,
 * most of all one at a domain with that very name. A claim nobody has checked yet counts a little, which brings it into
 * view, where it is checked.
 */
export function scoreAddress(address: string | undefined, q: string, verdict: boolean | null | undefined): number {
  if (!address) return 0;
  const [name, domain] = address.includes('@') ? (fold(address).split('@') as [string, string]) : ['_', fold(address)];
  const whole = fold(q).replace(/\s+/g, '');
  const site = domain.split('.').slice(0, -1).includes(whole);
  const worth = site && (name === '_' || name === whole) ? 60 : name === whole ? 40 : 12;
  // Quite a few websites do not let browsers ask. That says nothing about the person.
  return verdict ? worth : verdict === false ? 0 : worth / 2;
}

export interface Signals {
  follows: ReadonlySet<string>;
  /** How many of the people you follow follow them. */
  friends: ReadonlyMap<string, number>;
  /** Place in the answer of a search relay. */
  remote?: ReadonlyMap<string, number>;
  /** Place in the answer of a relay that orders people by trust. */
  trusted?: ReadonlyMap<string, number>;
  verdict?(pubkey: string, address: string | undefined): boolean | null | undefined;
}
export function rankPeople(events: Iterable<NostrEvent>, q: string, { follows, friends, remote = new Map(), trusted = new Map(), verdict = () => undefined }: Signals): string[] {
  const out: { pubkey: string; score: number }[] = [];
  for (const e of events) {
    const own = scorePerson(e, q);
    const rank = remote.get(e.pubkey);
    if (!own) continue;
    const place = trusted.get(e.pubkey);
    // More than any name or address can add up to for a copy, less than someone you follow.
    const trust = place === undefined ? 0 : Math.max(20, 160 - place * 12);
    // Someone you know, or someone people you know follow, is more likely meant than a namesake.
    const { address } = parseProfile(e.pubkey, e);
    const known = (follows.has(e.pubkey) ? 200 : 0) + Math.min(100, (friends.get(e.pubkey) ?? 0) * 12);
    out.push({ pubkey: e.pubkey, score: own + known + trust + scoreAddress(address, q, verdict(e.pubkey, address)) + (rank === undefined ? 0 : Math.max(0, 15 - rank)) });
  }
  return out.sort((a, b) => b.score - a.score || (a.pubkey < b.pubkey ? -1 : 1)).map((x) => x.pubkey);
}
export function pickNotes(events: Iterable<NostrEvent>, q: string, isHidden: (e: NostrEvent) => boolean, limit = 30): NostrEvent[] {
  const seen = new Map<string, number>();
  const out: NostrEvent[] = [];
  for (const e of [...events].sort((a, b) => b.created_at - a.created_at)) {
    if (out.length >= limit) break;
    if (isHidden(e) || !matchesText(e, q) || isSpammy(e)) continue;
    const n = seen.get(e.pubkey) ?? 0;
    if (n >= PER_AUTHOR) continue;
    seen.set(e.pubkey, n + 1);
    out.push(e);
  }
  return out;
}
/** Walls of topics are written for search results, not for people. */
export const isSpammy = (e: NostrEvent) => e.tags.filter((t) => t[0] === 't').length > 8 || parseContent(e).topics.length + parseContent(e).tokens.filter((t) => t.type === 'topic').length > 6;
/** For topic pages. Stable reference: timelines compare it. */
export const worthReading = (e: NostrEvent) => !isSpammy(e) && !isReply(e);

/** Everything already on this device that could match. */
export async function warmUp(client: NostrClient): Promise<void> {
  await Promise.all([client.loadCached({ kinds: [Kind.Profile], limit: 1500 }), client.loadCached({ kinds: [Kind.Note], limit: 600 })]);
}

const bare = (url: string) => url.replace(/\/+$/, '');
export const ranked = (url: string) => RANKED_SEARCH.some((r) => bare(r) === bare(url));

/**
 * Asks search relays. Results go through the usual signature check into the store. Relays that do not
 * know NIP-50 ignore the question and send anything, which is why callers match the text again.
 */
export function askRelays(client: NostrClient, relays: string[], q: string, on: (e: NostrEvent, position: number, url: string) => void): { done: Promise<{ answered: number }>; stop(): void } {
  const people: Filter = { kinds: [Kind.Profile], search: q, limit: 30 };
  const notes: Filter = { kinds: [Kind.Note], search: q, limit: 40 };
  let stopped = false;
  let answered = 0;
  const jobs: Promise<unknown>[] = [];
  const position = new Map<string, number>();
  let finish: (r: { answered: number }) => void;
  const done = new Promise<{ answered: number }>((r) => (finish = r));
  const sub = client.pool.subscribe(
    // The ones that rank people only know people, and may refuse the whole question otherwise.
    relays.map((url) => ({ url, filters: ranked(url) ? [people] : [people, notes] })),
    {
      onevent(e, url) {
        const list = `${url} ${e.kind}`;
        const at = position.get(list) ?? 0;
        position.set(list, at + 1);
        // A relay that ignores the limit does not get to flood the phone.
        if (at > 200) return;
        jobs.push(client.ingest(e, url).then((ok) => ok && !stopped && on(client.store.get(e.id) ?? e, at, url)));
      },
      oneose: (_url, ok) => {
        if (ok) answered++;
      },
      ondone: () => void Promise.all(jobs).then(() => finish({ answered })),
    },
  );
  void done.then(() => sub.close());
  return {
    done,
    stop() {
      stopped = true;
      sub.close();
      finish({ answered });
    },
  };
}

export { lookUpAddress, type Lookup } from '@/lib/nip05';
