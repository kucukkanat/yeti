import { ACCEPT, prepareMedia } from '@/features/media/prepare';

export interface Attachment {
  id: string;
  kind: 'image' | 'video';
  blob: Blob;
  preview: string;
  width: number;
  height: number;
  blurhash: string;
  alt: string;
}
let n = 0;

/** Opens the photo picker. Empty when nothing was chosen. */
export function pickPictures(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = ACCEPT;
    input.multiple = true;
    // iOS drops the result of an input that is not in the page.
    input.style.display = 'none';
    const done = (f: File[]) => {
      input.remove();
      resolve(f);
    };
    input.onchange = () => done([...(input.files ?? [])]);
    input.oncancel = () => done([]);
    document.body.append(input);
    input.click();
  });
}

/** Made ready by the media feature: right way up, a sensible size, without the place it was taken. */
export async function prepare(file: File): Promise<Attachment> {
  const { blurhash = '', ...ready } = await prepareMedia(file);
  return { id: `a${++n}`, ...ready, blurhash, preview: URL.createObjectURL(ready.blob), alt: '' };
}

/** NIP-92 */
export function imetaTag(url: string, sha256: string, a: Pick<Attachment, 'blob' | 'width' | 'height' | 'blurhash' | 'alt'>): string[] {
  const alt = a.alt.replace(/\s+/g, ' ').trim();
  return ['imeta', `url ${url}`, `m ${a.blob.type}`, `dim ${a.width}x${a.height}`, `x ${sha256}`, ...(a.blurhash ? [`blurhash ${a.blurhash}`] : []), ...(alt ? [`alt ${alt}`] : [])];
}
