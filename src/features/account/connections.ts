import { createStore, useStore } from '@/lib/store';
import { client, Kind, useMe, useOwnKnown, useReplaceable, type NostrEvent } from '@/nostr';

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

export const hostOf = (url: string) => url.replace(/^wss?:\/\//, '');

/** What was just chosen, by address, shown until the change is signed and stored. Null means removed. */
const wanted = createStore<Readonly<Record<string, Uses | null>>>({});
type Uses = Pick<Connection, 'read' | 'write'>;
const defaults = client.router.defaults.map((url) => ({ url, read: true, write: true }));

/** The list with changes that are still on their way. */
export function applyChanges(list: Connection[], changes: Readonly<Record<string, Uses | null>>): Connection[] {
  const known = new Set(list.map((c) => c.url));
  return [
    ...list.flatMap((c) => (changes[c.url] === null ? [] : [{ ...c, ...changes[c.url] }])),
    ...Object.entries(changes).flatMap(([url, to]) => (to && !known.has(url) ? [{ url, ...to }] : [])),
  ];
}

/** `ready` is false until it is certain what the person's own list says. Nothing can be changed before that. */
export function useConnections(): { list: Connection[]; own: boolean; ready: boolean } {
  const event = useReplaceable(Kind.RelayList, useMe());
  const changes = useStore(wanted);
  const ready = useOwnKnown(Kind.RelayList);
  const list = parseConnections(event, client.pool.normalize);
  return { list: applyChanges(list.length ? list : defaults, changes), own: list.length > 0, ready };
}
const edits = new Map<string, number>();
/** Adds, changes or (with null) removes one connection, at once on screen. Rejects, and shows it as it was, when it could not be saved. */
export async function changeConnection(url: string, to: Uses | null): Promise<void> {
  const mine = (edits.get(url) ?? 0) + 1;
  edits.set(url, mine);
  wanted.set((w) => ({ ...w, [url]: to }));
  try {
    await client.actions.changeRelay(url, to);
  } finally {
    if (edits.get(url) === mine)
      wanted.set((w) => {
        const { [url]: _done, ...rest } = w;
        return rest;
      });
  }
}

/** Milliseconds until the server answered a small question, or null when it did not. */
export async function ping(url: string): Promise<number | null> {
  const start = performance.now();
  const { answered } = await client.fetch([{ kinds: [Kind.RelayList], authors: [client.session.pubkey ?? '0'.repeat(64)], limit: 1 }], { relays: [url] });
  return answered.length ? Math.round(performance.now() - start) : null;
}
