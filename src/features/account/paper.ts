import { APP_NAME } from '@/config';
import { href, shareUrl } from '@/lib/base';
import { links } from '@/lib/links';
import { qr } from './qr.ts';

/** A4 with 200 dots to the inch. */
const [W, H] = [1654, 2339];
const MARGIN = 150;
const INK = '#10162f';

/** Opens the app with the backup filled in. What follows the # stays on the phone: browsers do not send it to any server. */
export const paperLink = (encrypted: string) => `${shareUrl(links.signIn)}#${encrypted}`;
/** Groups of four, which are easier to type than one long word. */
export const inGroups = (s: string, perLine = 9) => (s.match(/.{1,4}/g) ?? []).reduce<string[]>((lines, g, i) => (i % perLine ? lines.push(`${lines.pop()!} ${g}`) : lines.push(g), lines), []);

/** One page to print: a code for the camera, the same as text, and what to do with it. Everything on it is encrypted. */
export async function paperBackup(name: string, encrypted: string, now = new Date()): Promise<Blob> {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [W, H];
  const g = canvas.getContext('2d')!;
  const family = getComputedStyle(document.body).fontFamily;
  const yeti = new Image();
  yeti.src = href('/mascot/still.webp');
  // The page is as good without him.
  await Promise.all([yeti.decode().catch(() => undefined), document.fonts.load(`800 40px ${family}`).catch(() => undefined)]);
  g.fillStyle = '#fff';
  g.fillRect(0, 0, W, H);
  g.textBaseline = 'alphabetic';
  const write = (text: string, x: number, y: number, size: number, weight = 500, width = W - MARGIN - x) => {
    g.fillStyle = INK;
    g.font = `${weight} ${size}px ${family}`;
    let line = '';
    for (const word of text.split(' ')) {
      const next = line ? `${line} ${word}` : word;
      if (line && g.measureText(next).width > width) {
        g.fillText(line, x, y);
        y += size * 1.35;
        line = word;
      } else line = next;
    }
    g.fillText(line, x, y, width);
    return y + size * 1.35;
  };

  if (yeti.naturalWidth) g.drawImage(yeti, W - MARGIN - 270, 90, 270, (270 * yeti.naturalHeight) / yeti.naturalWidth);
  write(`${APP_NAME} account backup`, MARGIN, 220, 78, 800, 1000);
  write(name, MARGIN, 300, 46, 700, 1000);
  write(`Made on ${now.toISOString().slice(0, 10)}`, MARGIN, 362, 34, 500, 1000);

  // Whole dots for every square, so that printers keep the edges sharp.
  const grid = qr(paperLink(encrypted), true);
  const dot = Math.floor(720 / grid.length);
  const [left, top] = [MARGIN, 480];
  g.fillStyle = '#000';
  grid.forEach((row, y) => row.forEach((on, x) => on && g.fillRect(left + x * dot, top + y * dot, dot, dot)));
  const x = left + grid.length * dot + 80;
  let y = write('To get back in', x, top + 46, 46, 800) + 24;
  for (const [i, step] of ['Scan the code with the camera of your phone and open the link.', 'Type your password.', 'Sign in.'].entries()) {
    write(`${i + 1}.`, x, y, 36, 800);
    y = write(step, x + 52, y, 36) + 20;
  }
  write('It is encrypted. Whoever finds this paper still needs your password.', x, y + 24, 32);

  y = top + grid.length * dot + 110;
  y = write('If the code cannot be read', MARGIN, y, 46, 800);
  y = write(`Open ${shareUrl(links.home).replace(/^https?:\/\//, '')}, choose “I already have an account” and type this. Spaces do not matter.`, MARGIN, y, 34) + 30;
  g.font = '600 43px ui-monospace, Menlo, Consolas, "Courier New", monospace';
  for (const line of inGroups(encrypted)) {
    g.fillText(line, MARGIN, y, W - 2 * MARGIN);
    y += 66;
  }

  y += 60;
  g.strokeStyle = INK;
  g.lineWidth = 4;
  g.strokeRect(MARGIN, y, W - 2 * MARGIN, 330);
  write('The password is not on this paper', MARGIN + 44, y + 84, 42, 800);
  write('Keep it somewhere else. Without it this backup is useless. Nobody can reset it.', MARGIN + 44, y + 146, 32, 500, W - 2 * MARGIN - 88);
  write('Where I keep it:', MARGIN + 44, y + 268, 34, 700);
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(MARGIN + 340, y + 272);
  g.lineTo(W - MARGIN - 44, y + 272);
  g.stroke();

  const jpeg = await new Promise<Blob>((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error('This browser could not draw the page.'))), 'image/jpeg', 0.92));
  return pdf(new Uint8Array(await jpeg.arrayBuffer()), W, H);
}

/** The smallest PDF there is: one A4 page filled with one picture. Phones and computers print these at the right size. */
export function pdf(jpeg: Uint8Array<ArrayBuffer>, width: number, height: number): Blob {
  const page = 'q 595 0 0 842 0 0 cm /I Do Q';
  const parts: (string | Uint8Array<ArrayBuffer>)[] = ['%PDF-1.4\n'];
  let size = parts[0]!.length;
  const at: number[] = [];
  const add = (...p: typeof parts) => p.forEach((x) => (parts.push(x), (size += x.length)));
  [
    ['<< /Type /Catalog /Pages 2 0 R >>'],
    ['<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
    ['<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /I 5 0 R >> >> /Contents 4 0 R >>'],
    [`<< /Length ${page.length} >>\nstream\n${page}\nendstream`],
    [`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`, jpeg, '\nendstream'],
  ].forEach((o, i) => {
    at.push(size);
    add(`${i + 1} 0 obj\n`, ...o, '\nendobj\n');
  });
  const table = size;
  add(`xref\n0 6\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}
