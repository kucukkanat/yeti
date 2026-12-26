/** Opens the photo picker. Resolves null when nothing was chosen. */
export function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    // iOS drops the result of an input that is not in the page.
    input.style.display = 'none';
    const done = (f: File | null) => {
      input.remove();
      resolve(f);
    };
    input.onchange = () => done(input.files?.[0] ?? null);
    input.oncancel = () => done(null);
    document.body.append(input);
    input.click();
  });
}

/** The largest centred square of a picture, a little above the middle when it is tall: that is where faces are. */
export function squareOf(width: number, height: number) {
  const side = Math.min(width, height);
  return { x: (width - side) / 2, y: (height - side) * (height > width ? 0.35 : 0.5), side };
}

/**
 * Makes a small square profile picture. Drawing it again also drops location and camera details
 * that phones store inside photos.
 */
export async function profilePicture(file: Blob, size = 640): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const { x, y, side } = squareOf(img.naturalWidth, img.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = Math.min(size, Math.max(64, Math.round(side)));
    const g = canvas.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.fillStyle = '#fff';
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(img, x, y, side, side, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.86));
    if (!blob) throw new Error('empty');
    return blob;
  } catch {
    throw new Error('That picture cannot be opened. Try another one.');
  } finally {
    URL.revokeObjectURL(url);
  }
}
