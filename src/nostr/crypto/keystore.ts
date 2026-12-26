import { openDB, type IDBPDatabase } from 'idb';
import { STORAGE_PREFIX } from '../../config-static.ts';

/**
 * Secrets at rest. Each value is sealed with an AES-GCM key that WebCrypto refuses to export,
 * so a copy of the database file alone is not enough to read it.
 * Runs inside the crypto worker; the page never needs the raw key.
 */
let dbp: Promise<IDBPDatabase> | undefined;
let wrapKey: Promise<CryptoKey> | undefined;

const forget = () => {
  dbp = undefined;
};
const db = () =>
  (dbp ??= openDB(`${STORAGE_PREFIX}-keys`, 1, {
    upgrade(d) {
      d.createObjectStore('wrap');
      d.createObjectStore('secrets');
      d.createObjectStore('sealed');
    },
    // iOS drops the connection of an app that was in the background for long. The next call opens a new one.
    terminated: forget,
  }).catch((e: unknown) => {
    forget();
    throw e;
  }));

/** Tries once more with a new connection when the old one turns out to be dead before anyone was told. */
async function withDb<T>(work: (d: IDBPDatabase) => Promise<T>): Promise<T> {
  try {
    return await work(await db());
  } catch (e) {
    if (!['UnknownError', 'InvalidStateError', 'AbortError'].includes((e as Error)?.name)) throw e;
    forget();
    return work(await db());
  }
}

const loadWrapKey = (): Promise<CryptoKey> => withDb(async (d) => {
  const existing = (await d.get('wrap', 'k')) as CryptoKey | undefined;
  if (existing) return existing;
  const fresh = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  // Another tab may have won the race: only write when still absent, then use whatever is stored.
  const tx = d.transaction('wrap', 'readwrite');
  const current = (await tx.store.get('k')) as CryptoKey | undefined;
  // There but unreadable is not the same as absent: replacing it would lose every key sealed with it.
  if (!current && (await tx.store.getKey('k')) !== undefined) throw new Error('The account key cannot be read right now. Close the app and open it again.');
  if (!current) await tx.store.put(fresh, 'k');
  await tx.done;
  return current ?? fresh;
});
const key = () =>
  (wrapKey ??= loadWrapKey().catch((e: unknown) => {
    wrapKey = undefined;
    throw e;
  }));

interface Sealed {
  iv: Uint8Array<ArrayBuffer>;
  data: ArrayBuffer;
}
type Area = 'secrets' | 'sealed';

async function put(area: Area, id: string, bytes: Uint8Array): Promise<void> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const additionalData = new TextEncoder().encode(id);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, await key(), new Uint8Array(bytes));
  await withDb((d) => d.put(area, { iv, data } satisfies Sealed, id));
}
async function get(area: Area, id: string): Promise<Uint8Array | undefined> {
  const s = (await withDb((d) => d.get(area, id))) as Sealed | undefined;
  if (!s) return undefined;
  const additionalData = new TextEncoder().encode(id);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: s.iv, additionalData }, await key(), s.data));
}

export const putSecret = (id: string, bytes: Uint8Array) => put('secrets', id, bytes);
export const getSecret = (id: string) => get('secrets', id);
export const deleteSecret = (id: string) => withDb((d) => d.delete('secrets', id));
export const listSecrets = async () => ((await withDb((d) => d.getAllKeys('secrets'))) as string[]) ?? [];

export const putSealed = (id: string, text: string) => put('sealed', id, new TextEncoder().encode(text));
export async function getSealed(prefix: string): Promise<[string, string][]> {
  const range = IDBKeyRange.bound(prefix, prefix + '\uffff');
  const keys = (await withDb((d) => d.getAllKeys('sealed', range))) as string[];
  const out: [string, string][] = [];
  for (const k of keys) {
    const v = await get('sealed', k).catch(() => undefined);
    if (v) out.push([k, new TextDecoder().decode(v)]);
  }
  return out;
}
export const deleteSealed = (prefix: string) => withDb((d) => d.delete('sealed', IDBKeyRange.bound(prefix, prefix + '\uffff')));
