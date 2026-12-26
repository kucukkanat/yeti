import type { NostrClient } from '@/nostr/client';
import { parseEntity } from '@/nostr/entities';
import { parseProfile, type Profile } from '@/nostr/profile';
import { isHex64, Kind } from '@/nostr/types';

const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** 0 is the best match, null is none. Accents and case do not matter. */
export function rank(p: Profile, query: string): number | null {
  const q = plain(query.trim());
  if (!q) return 0;
  const name = p.named ? plain(p.name) : '';
  if (name.startsWith(q)) return 0;
  if (name.split(/\s+/).some((w) => w.startsWith(q))) return 1;
  if (name.includes(q)) return 2;
  return p.address && plain(p.address).includes(q) ? 3 : null;
}

export interface Found {
  known: string[];
  others: string[];
}
/** Searches everyone this device has heard of. `known` are the people to put first. */
export function findPeople(client: NostrClient, known: string[], query: string, limit = 60): Found {
  const profile = (p: string) => parseProfile(p, client.store.replaceable(Kind.Profile, p));
  const pick = (list: string[]) =>
    list
      .flatMap((p) => {
        const x = profile(p);
        const r = rank(x, query);
        return r === null ? [] : [{ p, r, x }];
      })
      .sort((a, b) => a.r - b.r || Number(b.x.named) - Number(a.x.named) || a.x.name.localeCompare(b.x.name))
      .slice(0, limit)
      .map((x) => x.p);
  const first = new Set(known);
  const others = query.trim() ? client.store.query({ kinds: [Kind.Profile] }).map((e) => e.pubkey).filter((p) => !first.has(p)) : [];
  return { known: pick([...first]), others: pick(others) };
}
/** Asks the relays by name. What they find lands in the store; not all of them can search. */
export const searchRelays = (client: NostrClient, query: string) =>
  client.fetch([{ kinds: [Kind.Profile], search: query.trim().slice(0, 100), limit: 30 }], { relays: [...new Set([...client.router.indexers, ...client.router.defaults])] });

const ADDRESS = /^([a-z0-9._-]+)@((?:[a-z0-9-]+\.)+[a-z]{2,})$/i;
export const looksLikeAddress = (text: string) => ADDRESS.test(text.trim());

/** Someone named exactly: a pasted id or profile link, or an address such as name@example.com (NIP-05). Null when there is no such person. */
export async function exactPerson(text: string): Promise<string | null> {
  const input = text.trim();
  const id = input.match(/(?:npub|nprofile)1[02-9ac-hj-np-z]+/i)?.[0] ?? (isHex64(input) ? input : '');
  const e = id ? parseEntity(id) : null;
  if (e?.type === 'profile') return e.pubkey;
  const m = ADDRESS.exec(input);
  if (!m) return null;
  const name = m[1]!.toLowerCase();
  try {
    // NIP-05 forbids redirects: following one would let another site answer.
    const r = await fetch(`https://${m[2]!.toLowerCase()}/.well-known/nostr.json?name=${encodeURIComponent(name)}`, {
      redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(6000),
    });
    const body = (await r.json()) as { names?: Record<string, unknown> } | null;
    const found = body?.names?.[name];
    return isHex64(found) ? found : null;
  } catch {
    return null;
  }
}
