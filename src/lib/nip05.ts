import { isHex64 } from '../nostr/types.ts';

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
