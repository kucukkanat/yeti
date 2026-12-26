import { encode } from 'blurhash';

export interface Prepared {
  blob: Blob;
  width: number;
  height: number;
  blurhash?: string;
}
/** Large enough for a full-screen picture on any phone, small enough to upload on a train. */
export const MAX_EDGE = 2048;
export const MAX_VIDEO = 100 * 1024 * 1024;
const MAX_PASS = 15 * 1024 * 1024;

export function fit(width: number, height: number, edge = MAX_EDGE) {
  const k = Math.min(1, edge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
/** Moving pictures cannot be drawn again without stopping them. */
export function isAnimated(b: Uint8Array): boolean {
  if (ascii(b, 0, 4) === 'GIF8') return true;
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 16) === 'WEBPVP8X') return (b[20]! & 2) !== 0;
  return false;
}
/** Drops EXIF and XMP blocks from a WebP container and corrects its header. */
export function stripWebp(b: Uint8Array): Uint8Array<ArrayBuffer> {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const parts: Uint8Array[] = [];
  for (let at = 12; at + 8 <= b.length; ) {
    const size = 8 + view.getUint32(at + 4, true);
    const end = Math.min(b.length, at + size + (size & 1));
    const id = ascii(b, at, at + 4);
    if (id !== 'EXIF' && id !== 'XMP ') {
      const part = b.slice(at, end);
      if (id === 'VP8X') part[8]! &= ~0x0c;
      parts.push(part);
    }
    at = end;
  }
  const out = new Uint8Array(12 + parts.reduce((n, p) => n + p.length, 0));
  out.set(b.subarray(0, 12));
  let at = 12;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  new DataView(out.buffer).setUint32(4, out.length - 8, true);
  return out;
}

/**
 * Phones write the place a video was taken into its `udta` and `meta` boxes. Blanks them in place:
 * the file keeps its length, so nothing that points into it has to change.
 */
export function stripMp4(b: Uint8Array): Uint8Array {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const walk = (from: number, to: number) => {
    for (let at = from; at + 8 <= to; ) {
      let size = view.getUint32(at);
      let head = 8;
      if (size === 1 && at + 16 <= to) {
        size = Number(view.getBigUint64(at + 8));
        head = 16;
      } else if (size === 0) size = to - at;
      if (size < head || at + size > to) return;
      const type = ascii(b, at + 4, at + 8);
      if (type === 'udta' || type === 'meta' || type === 'uuid') {
        b.set([0x66, 0x72, 0x65, 0x65], at + 4); // free
        b.fill(0, at + head, at + size);
      } else if (type === 'moov' || type === 'trak') walk(at + head, at + size);
      at += size;
    }
  };
  walk(0, b.length);
  return b;
}

function hash(source: CanvasImageSource, width: number, height: number): string | undefined {
  try {
    const s = fit(width, height, 32);
    const c = document.createElement('canvas');
    c.width = s.width;
    c.height = s.height;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(source, 0, 0, s.width, s.height);
    return encode(g.getImageData(0, 0, s.width, s.height).data, s.width, s.height, width >= height ? 4 : 3, width >= height ? 3 : 4);
  } catch {
    return undefined;
  }
}
const withHash = (blurhash: string | undefined) => (blurhash ? { blurhash } : {});

const toBlob = (c: HTMLCanvasElement, type: string, quality: number) => new Promise<Blob | null>((r) => c.toBlob(r, type, quality));

/** Turned upright, at most 2048 px, and drawn anew, which leaves behind the place and camera details stored in photos. */
export async function prepareImage(file: Blob): Promise<Prepared> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    try {
      // The browser applies the rotation stored in the photo.
      await img.decode();
    } catch {
      throw new Error('That picture cannot be opened here. Try another one.');
    }
    const { naturalWidth: w, naturalHeight: h } = img;
    if (!w || !h) throw new Error('That picture cannot be opened here. Try another one.');
    const bytes = file.size <= MAX_PASS ? new Uint8Array(await file.arrayBuffer()) : new Uint8Array(await file.slice(0, 64).arrayBuffer());
    if (isAnimated(bytes)) {
      if (file.size > MAX_PASS) throw new Error('That animation is too large. The limit is 15 MB.');
      const webp = ascii(bytes, 0, 4) === 'RIFF';
      return { blob: new Blob([webp ? stripWebp(bytes) : bytes], { type: webp ? 'image/webp' : 'image/gif' }), width: w, height: h, ...withHash(hash(img, w, h)) };
    }
    const size = fit(w, h);
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const g = canvas.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, size.width, size.height);
    let blob = await toBlob(canvas, 'image/webp', 0.84);
    if (blob?.type !== 'image/webp') {
      // Safari cannot write WebP. JPEG has no transparency, so put white behind it.
      g.globalCompositeOperation = 'destination-over';
      g.fillStyle = '#fff';
      g.fillRect(0, 0, size.width, size.height);
      blob = await toBlob(canvas, 'image/jpeg', 0.86);
    }
    if (!blob) throw new Error('That picture is too large to handle here. Try a smaller one.');
    const blurhash = hash(canvas, size.width, size.height);
    // Phones allow only so much canvas memory; give it back at once.
    canvas.width = canvas.height = 0;
    return { blob, ...size, ...withHash(blurhash) };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function prepareVideo(file: Blob): Promise<Prepared> {
  if (file.size > MAX_VIDEO) throw new Error('That video is too large. The limit is 100 MB.');
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  try {
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.src = `${url}#t=0.1`;
    const ready = await new Promise<boolean>((resolve) => {
      v.onloadeddata = () => resolve(true);
      v.onerror = () => resolve(false);
      // iPhones may not fetch a frame before someone presses play. Size is enough; then there is no preview blur.
      v.onloadedmetadata = () => setTimeout(() => resolve(true), 1500);
      setTimeout(() => resolve(v.readyState >= 1), 5000);
    });
    v.onloadedmetadata = null;
    if (!ready || !v.videoWidth) throw new Error('That video cannot be played here. Try another one.');
    const [width, height] = [v.videoWidth, v.videoHeight];
    const blurhash = v.readyState >= 2 ? hash(v, width, height) : undefined;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const mp4 = ascii(bytes, 4, 8) === 'ftyp';
    if (mp4) stripMp4(bytes);
    // Phones call these quicktime, which some browsers then refuse to play although they could.
    return { blob: new Blob([bytes], { type: mp4 ? 'video/mp4' : file.type || 'video/webm' }), width, height, ...withHash(blurhash) };
  } finally {
    v.removeAttribute('src');
    v.load();
    URL.revokeObjectURL(url);
  }
}

/** What to accept in a file picker. */
export const ACCEPT = 'image/*,video/*';

/** Makes a chosen file ready to upload. Rejects with a message fit to show. */
export async function prepareMedia(file: File): Promise<Prepared & { kind: 'image' | 'video' }> {
  // Some phones hand over files without a type.
  const kind = file.type.startsWith('video/') || /\.(mov|mp4|m4v|webm)$/i.test(file.name) ? 'video' : 'image';
  if (file.type === 'image/svg+xml') throw new Error('That kind of picture cannot be added. Try a photo or a screenshot.');
  return { ...(await (kind === 'video' ? prepareVideo : prepareImage)(file)), kind };
}
