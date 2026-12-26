import { createStore, useStore } from '@/lib/store';
import { client, Kind, useMe, useReplaceable, type NostrEvent } from '@/nostr';

export interface Connection {
  url: string;
  read: boolean;
  write: boolean;
}

/** NIP-65: no marker means both. */
export function parseConnections(event: Pick<NostrEvent, 'tags'> | undefined, normalize: (url: string) => string | null): Connection[] {
  const out = new Map<string, Connection>();
  for (const [name, raw, marker] of event?.tags ?? []) {
    const url = name === 'r' && raw ? normalize(raw) : null;
    if (!url) continue;
    const had = out.get(url);
    out.set(url, { url, read: marker !== 'write' || !!had?.read, write: marker !== 'read' || !!had?.write });
  }
  return [...out.values()];
}

/** Without somewhere to read and somewhere to post, the app is mute or deaf. Null when the change is fine. */
export function connectionProblem(next: Connection[]): string | null {
  if (!next.some((c) => c.write)) return 'Keep at least one connection for posting.';
  if (!next.some((c) => c.read)) return 'Keep at least one connection for reading.';
  return null;
}

export const hostOf = (url: string) => url.replace(/^wss?:\/\//, '');

/** What was just chosen, shown until the change is signed and stored. */
const wanted = createStore<Connection[] | null>(null);
const defaults = client.router.defaults.map((url) => ({ url, read: true, write: true }));

export function useConnections(): { list: Connection[]; own: boolean } {
  const event = useReplaceable(Kind.RelayList, useMe());
  const next = useStore(wanted);
  const list = parseConnections(event, client.pool.normalize);
  return { list: next ?? (list.length ? list : defaults), own: list.length > 0 };
}
let edit = 0;
/** Shows the change at once. Rejects, and shows the old list again, when it could not be saved. */
export async function saveConnections(next: Connection[]): Promise<void> {
  const problem = connectionProblem(next);
  if (problem) throw new Error(problem);
  const mine = ++edit;
  wanted.set(next);
  try {
    await client.actions.setRelays(next);
  } finally {
    if (mine === edit) wanted.set(null);
  }
}

/** Milliseconds until the server answered a small question, or null when it did not. */
export async function ping(url: string): Promise<number | null> {
  const start = performance.now();
  const { answered } = await client.fetch([{ kinds: [Kind.RelayList], authors: [client.session.pubkey ?? '0'.repeat(64)], limit: 1 }], { relays: [url] });
  return answered.length ? Math.round(performance.now() - start) : null;
}
