import { DEFAULT_MEDIA_SERVERS } from '../config.ts';
import type { NostrClient } from './client.ts';
import { safeUrl } from './profile.ts';
import type { NostrEvent } from './types.ts';
import { Kind, tagValues } from './types.ts';

export interface Uploaded {
  url: string;
  sha256: string;
  size: number;
  type: string;
}
export interface UploadOptions {
  /** 0 to 1. */
  onprogress?: (share: number) => void;
  signal?: AbortSignal;
}
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

/** Where this person keeps media: their own list (kind 10063), or the defaults. */
export function mediaServers(client: NostrClient): string[] {
  const me = client.session.pubkey;
  const list = me ? client.store.replaceable(Kind.MediaServers, me) : undefined;
  const own = list ? tagValues(list, 'server').flatMap((u) => safeUrl(u) ?? []) : [];
  return [...new Set((own.length ? own : DEFAULT_MEDIA_SERVERS).map((u) => u.replace(/\/+$/, '')))];
}

function put(server: string, blob: Blob, auth: string, { onprogress, signal }: UploadOptions): Promise<string> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('PUT', `${server}/upload`);
    x.setRequestHeader('authorization', auth);
    if (blob.type) x.setRequestHeader('content-type', blob.type);
    x.upload.onprogress = (e) => {
      if (e.lengthComputable) onprogress?.(e.loaded / e.total);
    };
    // Two minutes, and longer for video on a slow line.
    x.timeout = Math.max(120000, blob.size / 50);
    x.onload = () => (x.status >= 200 && x.status < 300 ? resolve(x.responseText) : reject(new Error('refused')));
    x.onerror = x.ontimeout = () => reject(new Error('unreachable'));
    x.onabort = () => reject(new DOMException('Cancelled.', 'AbortError'));
    signal?.addEventListener('abort', () => x.abort(), { once: true });
    if (signal?.aborted) return reject(new DOMException('Cancelled.', 'AbortError'));
    x.send(blob);
  });
}

/** Stores a file on the first Blossom server that takes it (BUD-02). Rejects with a message fit to show. */
export async function uploadBlob(client: NostrClient, blob: Blob, opts: UploadOptions = {}): Promise<Uploaded> {
  const sha256 = hex(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
  const now = Math.floor(Date.now() / 1000);
  const signer = await client.session.signer();
  // Signed for this one file and a few minutes. It is never published.
  const event: NostrEvent = await signer.signEvent({ kind: Kind.BlossomAuth, created_at: now, content: 'Upload a file', tags: [['t', 'upload'], ['x', sha256], ['expiration', String(now + 600)]] });
  const auth = `Nostr ${btoa(JSON.stringify(event))}`;
  for (const server of mediaServers(client)) {
    try {
      const r = JSON.parse(await put(server, blob, auth, opts)) as { url?: unknown; sha256?: unknown };
      const url = safeUrl(r.url);
      if (url && r.sha256 === sha256) return { url, sha256, size: blob.size, type: blob.type };
    } catch (e) {
      if (opts.signal?.aborted) throw e;
    }
  }
  throw new Error(navigator.onLine === false ? 'You are offline. Try again when you have a connection.' : 'The file could not be uploaded. Try again in a moment.');
}
