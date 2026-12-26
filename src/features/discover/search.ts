import type { Filter, NostrClient, NostrEvent, Entity } from '@/nostr';
import { isHex64, isReply, Kind, parseContent, parseEntity, parseProfile } from '@/nostr';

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

export function rankPeople(events: Iterable<NostrEvent>, q: string, follows: ReadonlySet<string>, friends: ReadonlyMap<string, number>, remote: ReadonlyMap<string, number> = new Map()): string[] {
  const out: { pubkey: string; score: number }[] = [];
  for (const e of events) {
    const own = scorePerson(e, q);
    const rank = remote.get(e.pubkey);
    if (!own) continue;
    // Someone you know, or someone people you know follow, is more likely meant than a namesake.
    out.push({ pubkey: e.pubkey, score: own + (follows.has(e.pubkey) ? 60 : 0) + Math.min(50, (friends.get(e.pubkey) ?? 0) * 8) + (rank === undefined ? 0 : Math.max(0, 15 - rank)) });
  }
  return out.sort((a, b) => b.score - a.score || (a.pubkey < b.pubkey ? -1 : 1)).map((x) => x.pubkey);
}
export function pickNotes(events: Iterable<NostrEvent>, q: string, isMuted: (p: string) => boolean, limit = 30): NostrEvent[] {
  const seen = new Map<string, number>();
  const out: NostrEvent[] = [];
  for (const e of [...events].sort((a, b) => b.created_at - a.created_at)) {
    if (out.length >= limit) break;
    if (isMuted(e.pubkey) || !matchesText(e, q) || isSpammy(e)) continue;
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

/**
 * Asks search relays. Results go through the usual signature check into the store. Relays that do not
 * know NIP-50 ignore the question and send anything, which is why callers match the text again.
 */
export function askRelays(client: NostrClient, relays: string[], q: string, on: (e: NostrEvent, position: number) => void): { done: Promise<{ answered: number }>; stop(): void } {
  const filters: Filter[] = [
    { kinds: [Kind.Profile], search: q, limit: 30 },
    { kinds: [Kind.Note], search: q, limit: 40 },
  ];
  let stopped = false;
  let answered = 0;
  const jobs: Promise<unknown>[] = [];
  const position = new Map<string, number>();
  let finish: (r: { answered: number }) => void;
  const done = new Promise<{ answered: number }>((r) => (finish = r));
  const sub = client.pool.subscribe(
    relays.map((url) => ({ url, filters })),
    {
      onevent(e, url) {
        const at = position.get(url) ?? 0;
        position.set(url, at + 1);
        // A relay that ignores the limit does not get to flood the phone.
        if (at > 200) return;
        jobs.push(client.ingest(e, url).then((ok) => ok && !stopped && on(client.store.get(e.id) ?? e, at)));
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

export type Lookup = { state: 'found'; pubkey: string; relays: string[] } | { state: 'missing' } | { state: 'unreachable' };
/** NIP-05: asks the domain who the name belongs to. Many domains do not allow browsers to ask; that is not an error. */
export async function lookUpAddress(address: string, fetcher: typeof fetch = fetch): Promise<Lookup> {
  const [name = '_', domain = ''] = address.split('@');
  try {
    // The specification forbids following redirects.
    const r = await fetcher(`https://${domain}/.well-known/nostr.json?name=${encodeURIComponent(name)}`, { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(6000) });
    if (!r.ok) return { state: r.status === 404 ? 'missing' : 'unreachable' };
    const d = (await r.json()) as { names?: Record<string, unknown>; relays?: Record<string, unknown> } | null;
    const names = d?.names ?? {};
    const key = Object.keys(names).find((k) => k.toLowerCase() === name);
    const pubkey = key === undefined ? undefined : names[key];
    if (!isHex64(pubkey)) return { state: 'missing' };
    const relays = d?.relays?.[pubkey];
    return { state: 'found', pubkey, relays: Array.isArray(relays) ? relays.filter((x): x is string => typeof x === 'string').slice(0, 5) : [] };
  } catch {
    return { state: 'unreachable' };
  }
}
