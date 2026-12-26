import { MAX_VIDEO, prepareMedia } from '@/features/media/prepare';
import { safeUrl, tagValue } from '@/nostr';
import type { Message } from './model';

/** Files in private messages (NIP-17, kind 15): encrypted with a key of their own, stored on a media server, the key sent in the message. */

export interface Outgoing {
  blob: Blob;
  kind: 'image' | 'video' | 'file';
  name: string;
  preview?: string;
  width?: number;
  height?: number;
  blurhash?: string;
}
export interface FileInfo {
  url: string;
  mime: string;
  kind: Outgoing['kind'];
  key: Uint8Array<ArrayBuffer>;
  nonce: Uint8Array<ArrayBuffer>;
  /** Hash of the encrypted file. */
  sha256?: string;
  size?: number;
  width?: number;
  height?: number;
  blurhash?: string;
}

/**
 * Types the browser may show. Everything else is only offered as a download, without its type: a page or a drawing
 * with scripts, opened from here, would run as if it were part of this app.
 */
const SHOWN = /^(image\/(png|jpeg|gif|webp|avif)|video\/(mp4|webm|quicktime))$/;
const ENDINGS: Record<string, string> = {
  'application/pdf': 'pdf', 'application/zip': 'zip', 'text/plain': 'txt', 'text/csv': 'csv', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'audio/wav': 'wav',
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov',
};
const kindOf = (mime: string): Outgoing['kind'] => (SHOWN.test(mime) ? (mime.startsWith('image/') ? 'image' : 'video') : 'file');
export const fileName = (mime: string) => `file.${ENDINGS[mime] ?? 'bin'}`;
export const sizeLabel = (bytes: number) => (bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${(bytes / 1e6).toFixed(1)} MB`);

const toHex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const digest = async (b: ArrayBuffer) => toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', b)));
/** Apps write keys in hex, some in base64. */
function bytes(s: string | undefined): Uint8Array<ArrayBuffer> | null {
  if (!s || s.length > 200) return null;
  if (/^([0-9a-f]{2})+$/i.test(s)) return new Uint8Array(s.match(/../g)!.map((x) => parseInt(x, 16)));
  try {
    return Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/** Null when the message lacks what is needed to open it. */
export function readFile(m: Pick<Message, 'content' | 'tags'>): FileInfo | null {
  const url = safeUrl(m.content.trim());
  const key = bytes(tagValue(m, 'decryption-key'));
  const nonce = bytes(tagValue(m, 'decryption-nonce'));
  if (!url || !key || !nonce || ![16, 32].includes(key.length) || nonce.length < 12 || tagValue(m, 'encryption-algorithm')?.toLowerCase() !== 'aes-gcm') return null;
  const mime = (tagValue(m, 'file-type') ?? '').toLowerCase().split(';')[0]!.trim();
  const [w, h] = /^(\d{1,5})x(\d{1,5})$/.exec(tagValue(m, 'dim') ?? '')?.slice(1).map(Number) ?? [];
  const sha256 = tagValue(m, 'x')?.toLowerCase();
  const size = Number(tagValue(m, 'size'));
  const blurhash = tagValue(m, 'blurhash');
  return {
    url, mime, key, nonce, kind: kindOf(mime),
    ...(sha256 && /^[0-9a-f]{64}$/.test(sha256) ? { sha256 } : {}),
    ...(size > 0 && Number.isFinite(size) ? { size } : {}),
    ...(w && h ? { width: w, height: h } : {}),
    ...(blurhash && blurhash.length < 120 ? { blurhash } : {}),
  };
}
/** For lists of conversations. */
export function sentWhat(m: Pick<Message, 'content' | 'tags'>): string {
  const kind = kindOf((tagValue(m, 'file-type') ?? '').toLowerCase());
  return kind === 'image' ? 'Sent a picture' : kind === 'video' ? 'Sent a video' : 'Sent a file';
}

/** Any one file. The picker opens in the tap itself. */
export function pickAnything(): Promise<File | undefined> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    // iOS drops the result of an input that is not in the page.
    input.style.display = 'none';
    const done = (f?: File) => {
      input.remove();
      resolve(f);
    };
    input.onchange = () => done(input.files?.[0]);
    input.oncancel = () => done();
    document.body.append(input);
    input.click();
  });
}
/** Photos and videos lose the place they were taken, as in public notes. Other files go as they are. */
export async function readyToSend(file: File): Promise<Outgoing> {
  if (kindOf(file.type) !== 'file' || /\.(heic|heif|mov|mp4|m4v|webm|jpe?g|png)$/i.test(file.name)) {
    const { kind, blob, width, height, blurhash } = await prepareMedia(file);
    return { blob, kind, name: kind === 'video' ? 'Video' : 'Picture', preview: URL.createObjectURL(blob), width, height, ...(blurhash ? { blurhash } : {}) };
  }
  if (file.size > MAX_VIDEO) throw new Error('That file is too big. 100 MB is the most.');
  if (!file.size) throw new Error('That file is empty.');
  return { blob: file, kind: 'file', name: file.name };
}

export async function encryptFile(f: Outgoing): Promise<{ blob: Blob; tags: string[][] }> {
  const key = crypto.getRandomValues(new Uint8Array(32));
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const plain = await f.blob.arrayBuffer();
  const secret = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt']), plain);
  return {
    blob: new Blob([secret], { type: 'application/octet-stream' }),
    tags: [
      ['file-type', f.blob.type.split(';')[0] || 'application/octet-stream'],
      ['encryption-algorithm', 'aes-gcm'],
      ['decryption-key', toHex(key)],
      ['decryption-nonce', toHex(nonce)],
      ['x', await digest(secret)],
      ['ox', await digest(plain)],
      ['size', String(secret.byteLength)],
      ...(f.width && f.height ? [['dim', `${f.width}x${f.height}`]] : []),
      ...(f.blurhash ? [['blurhash', f.blurhash]] : []),
    ],
  };
}

/** Never more than this, whatever the message says about the size. */
async function download(url: string): Promise<ArrayBuffer> {
  const r = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!r.ok || !r.body) throw new Error('The file is not available any more.');
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  const reader = r.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_VIDEO + 1024) {
      void reader.cancel();
      throw new Error('That file is too big to open here.');
    }
    parts.push(value);
  }
  return new Blob(parts).arrayBuffer();
}
export async function openFile(f: FileInfo): Promise<Blob> {
  const secret = await download(f.url).catch((e: unknown) => {
    throw e instanceof TypeError ? new Error('The file could not be loaded. Try again.') : e;
  });
  if (f.sha256 && (await digest(secret)) !== f.sha256) throw new Error('The file was changed on its way and cannot be opened.');
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: f.nonce }, await crypto.subtle.importKey('raw', f.key, 'AES-GCM', false, ['decrypt']), secret);
    return new Blob([plain], { type: f.kind === 'file' ? 'application/octet-stream' : f.mime });
  } catch {
    throw new Error('The file cannot be decrypted.');
  }
}

/** Opened files, only in memory and only the latest few. */
const opened = new Map<string, Promise<Blob>>();
const KEEP = 12;
export function openedFile(id: string, f: FileInfo): Promise<Blob> {
  const hit = opened.get(id);
  if (hit) return hit;
  const job = openFile(f);
  opened.set(id, job);
  job.catch(() => opened.delete(id));
  for (const old of opened.keys()) {
    if (opened.size <= KEEP) break;
    opened.delete(old);
  }
  return job;
}
export const forgetFiles = () => opened.clear();
