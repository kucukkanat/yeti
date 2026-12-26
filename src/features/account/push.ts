import { PUSH_SERVER } from '@/config';
import { exclusive } from '@/lib/locks';
import type { NostrClient } from '@/nostr';
import { installed, platform } from './platform.ts';

/** Notifications while the app is closed. A small server (`server/`) listens at relays and wakes the service worker. */
export interface PushPrefs {
  replies: boolean;
  mentions: boolean;
  likes: boolean;
}
export const PUSH_DEFAULTS: PushPrefs = { replies: true, mentions: true, likes: true };
interface Saved {
  prefs: PushPrefs;
  /** Which address of this device the server was told. */
  endpoint: string;
}
const keyOf = (pubkey: string) => `push:${pubkey}`;

export type PushSupport = 'yes' | 'install' | 'no';
export function pushSupport(): PushSupport {
  if (!PUSH_SERVER) return 'no';
  // iPhones offer this only to apps on the Home Screen.
  if (platform() === 'ios' && !installed()) return 'install';
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window ? 'yes' : 'no';
}

async function call<T>(path: string, body?: string, headers: Record<string, string> = {}): Promise<T> {
  let r: Response;
  try {
    r = await fetch(PUSH_SERVER + path, { ...(body ? { method: 'POST', body } : {}), headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, signal: AbortSignal.timeout(15000) });
  } catch {
    throw new Error('The notification server did not answer. Try again later.');
  }
  const v = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(v.error ?? 'The notification server had a problem. Try again later.');
  return v;
}

const bytes = (base64url: string) => Uint8Array.from(atob(base64url.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const same = (a: ArrayBuffer | null | undefined, b: Uint8Array) => !!a && a.byteLength === b.length && new Uint8Array(a).every((x, i) => x === b[i]);

/** NIP-98: proves to the server whose account this is. */
async function proof(client: NostrClient, pubkey: string, url: string, body: string): Promise<string> {
  const signer = await client.session.signer();
  if (signer.pubkey !== pubkey) throw new Error('Another account is in use now.');
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const e = await signer.signEvent({ kind: 27235, content: '', created_at: Math.floor(Date.now() / 1000), tags: [['u', url], ['method', 'POST'], ['payload', hash]] });
  return `Nostr ${btoa(JSON.stringify(e))}`;
}

async function tell(client: NostrClient, pubkey: string, prefs: PushPrefs): Promise<void> {
  const reg = await navigator.serviceWorker.getRegistration(import.meta.env.BASE_URL);
  if (!reg) throw new Error('Not ready yet. Close the app, open it again and retry.');
  const key = bytes((await call<{ publicKey: string }>('/api/config')).publicKey);
  let sub = await reg.pushManager.getSubscription();
  // Made for a server that is gone.
  if (sub && !same(sub.options.applicationServerKey, key)) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }).catch(() => {
    throw new Error('This browser could not turn on notifications.');
  });
  const { endpoint, keys } = sub.toJSON();
  const body = JSON.stringify({ endpoint, keys, prefs, relays: (client.router.inbox(pubkey) ?? []).slice(0, 4) });
  const path = '/api/subscribe';
  await call(path, body, { authorization: await proof(client, pubkey, PUSH_SERVER + path, body) });
  await client.db.set(keyOf(pubkey), { prefs, endpoint: endpoint! } satisfies Saved);
}

const alone = <T>(run: () => Promise<T>) => exclusive('yeti:push', run);

export const readPush = async (client: NostrClient, pubkey: string): Promise<PushPrefs | null> => {
  const saved = await client.db.get<Saved>(keyOf(pubkey));
  return saved && Notification.permission === 'granted' ? saved.prefs : null;
};
/** Turns notifications on, or changes what they are about. Call it from a tap: browsers ask for permission only then. */
export async function setPush(client: NostrClient, pubkey: string, prefs: PushPrefs): Promise<void> {
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications are blocked. Allow them in the settings of your device or browser.');
  await alone(() => tell(client, pubkey, prefs));
}
/** The server forgets this device for this account. Needs no signature, so it also works while signing out. */
export async function endPush(client: NostrClient, pubkey: string): Promise<void> {
  // Read at once, before signing out clears it.
  const saved = await client.db.get<Saved>(keyOf(pubkey));
  if (!saved) return;
  await alone(async () => {
    await call('/api/unsubscribe', JSON.stringify({ endpoint: saved.endpoint, pubkey }));
    await client.db.del(keyOf(pubkey));
  });
}

/** Browsers renew addresses now and then, and a server can lose its list. Looked after quietly at start. */
export async function keepPush(client: NostrClient, pubkey: string): Promise<void> {
  if (pushSupport() !== 'yes') return;
  const prefs = await readPush(client, pubkey);
  if (!prefs) return;
  await alone(async () => {
    const saved = await client.db.get<Saved>(keyOf(pubkey));
    const reg = await navigator.serviceWorker.getRegistration(import.meta.env.BASE_URL);
    if (!saved || !reg) return;
    const endpoint = (await reg.pushManager.getSubscription())?.endpoint;
    if (endpoint === saved.endpoint && (await call<{ known: boolean }>('/api/check', JSON.stringify({ endpoint, pubkey }))).known) return;
    // A signer elsewhere would ask its owner out of the blue. Then the switch shows that it is off.
    if (client.session.account?.kind === 'local') await tell(client, pubkey, prefs);
    else await client.db.del(keyOf(pubkey));
  });
}
