import { PUSH_SERVER } from '../config.ts';
import type { NostrClient } from './client.ts';

/** What the server behind notifications (`server/`) was told about this device. */
export interface PushPrefs {
  replies: boolean;
  mentions: boolean;
  likes: boolean;
  messages: boolean;
}
export interface PushRecord {
  prefs: PushPrefs;
  /** Which address of this device the server was told. */
  endpoint: string;
  /** Where the server was asked to listen. */
  relays?: string;
}
export const pushKey = (pubkey: string) => `push:${pubkey}`;

export async function pushCall<T>(path: string, body?: string, headers: Record<string, string> = {}): Promise<T> {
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

/**
 * Everyone gets a copy of the private messages they send, and nobody else can tell it from a new one. So the server
 * hears which envelopes are such copies and stays quiet about them. Sending never waits for this.
 */
export async function quietOwnCopy(client: NostrClient, pubkey: string, wrap: string): Promise<void> {
  if (!PUSH_SERVER) return;
  const saved = await client.db.get<PushRecord>(pushKey(pubkey));
  if (!saved?.prefs.messages) return;
  const body = JSON.stringify({ endpoint: saved.endpoint, pubkey, ids: [wrap] });
  for (let i = 0; i < 6; i++) {
    try {
      return void (await pushCall('/api/quiet', body));
    } catch {
      // Written offline: the envelope leaves with the connection, and so does this.
      await new Promise<void>((resolve) => {
        const go = () => {
          clearTimeout(timer);
          removeEventListener('online', go);
          resolve();
        };
        const timer = setTimeout(go, navigator.onLine ? 2000 : 3600000);
        addEventListener('online', go);
      });
    }
  }
}
