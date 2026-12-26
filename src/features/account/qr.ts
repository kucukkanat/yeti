/**
 * QR codes, byte mode. Low error correction suits codes shown on a clean screen; codes on paper get creases and stains.
 * Follows ISO/IEC 18004. Returns rows of booleans, true for dark.
 */
/** Error correction words in a block, and blocks, by version: for levels L and Q. */
const ECC_PER_BLOCK = [[0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30], [0, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30]] as const;
const BLOCKS = [[0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25], [0, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68]] as const;

function rawBits(v: number): number {
  let n = (16 * v + 128) * v + 64;
  if (v >= 2) {
    const a = Math.floor(v / 7) + 2;
    n -= (25 * a - 10) * a - 55;
    if (v >= 7) n -= 36;
  }
  return n;
}
const dataBytes = (v: number, level: 0 | 1) => Math.floor(rawBits(v) / 8) - ECC_PER_BLOCK[level][v]! * BLOCKS[level][v]!;

function multiply(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}
function divisor(degree: number): number[] {
  const r = [...Array<number>(degree - 1).fill(0), 1];
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) r[j] = multiply(r[j]!, root) ^ (r[j + 1] ?? 0);
    root = multiply(root, 2);
  }
  return r;
}
function remainder(data: number[], div: number[]): number[] {
  const r = div.map(() => 0);
  for (const b of data) {
    const f = b ^ r.shift()!;
    r.push(0);
    div.forEach((c, i) => (r[i]! ^= multiply(c, f)));
  }
  return r;
}

/** `sturdy`: a quarter of it may be damaged. */
export function qr(text: string, sturdy = false): boolean[][] {
  const level = sturdy ? 1 : 0;
  const bytes = [...new TextEncoder().encode(text)];
  let v = 1;
  const need = (n: number) => 4 + (n < 10 ? 8 : 16) + bytes.length * 8;
  while (need(v) > dataBytes(v, level) * 8) if (++v > 40) throw new Error('Too long for a QR code.');

  const bits: number[] = [];
  const add = (value: number, n: number) => {
    for (let i = n - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  add(4, 4);
  add(bytes.length, v < 10 ? 8 : 16);
  bytes.forEach((b) => add(b, 8));
  const capacity = dataBytes(v, level) * 8;
  add(0, Math.min(4, capacity - bits.length));
  add(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) add(pad, 8);
  const data = Array.from({ length: bits.length / 8 }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8).join(''), 2));

  // Split into blocks, add error correction, interleave.
  const count = BLOCKS[level][v]!;
  const ecc = ECC_PER_BLOCK[level][v]!;
  const total = Math.floor(rawBits(v) / 8);
  const short = count - (total % count);
  const size = Math.floor(total / count) - ecc;
  const div = divisor(ecc);
  const blocks: { data: number[]; ecc: number[] }[] = [];
  for (let i = 0, at = 0; i < count; i++) {
    const d = data.slice(at, (at += size + (i < short ? 0 : 1)));
    blocks.push({ data: d, ecc: remainder(d, div) });
  }
  const words: number[] = [];
  for (let i = 0; i <= size; i++) for (const b of blocks) if (i < b.data.length) words.push(b.data[i]!);
  for (let i = 0; i < ecc; i++) for (const b of blocks) words.push(b.ecc[i]!);

  // Fixed patterns.
  const n = v * 4 + 17;
  const grid = Array.from({ length: n }, () => Array<boolean>(n).fill(false));
  const fixed = Array.from({ length: n }, () => Array<boolean>(n).fill(false));
  const set = (x: number, y: number, dark: boolean) => {
    if (x < 0 || y < 0 || x >= n || y >= n) return;
    grid[y]![x] = dark;
    fixed[y]![x] = true;
  };
  for (let i = 0; i < n; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]] as const)
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        set(cx + dx, cy + dy, d !== 2 && d !== 4);
      }
  if (v > 1) {
    const a = Math.floor(v / 7) + 2;
    const step = v === 32 ? 26 : Math.ceil((v * 4 + 4) / (a * 2 - 2)) * 2;
    const at = [6, ...Array.from({ length: a - 1 }, (_, i) => n - 7 - (a - 2 - i) * step)];
    at.forEach((x, i) =>
      at.forEach((y, j) => {
        if ((i === 0 && j === 0) || (i === 0 && j === a - 1) || (i === a - 1 && j === 0)) return;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }),
    );
  }
  const format = (mask: number) => {
    const d = ((sturdy ? 3 : 1) << 3) | mask;
    let r = d;
    for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
    const b = ((d << 10) | r) ^ 0x5412;
    const bit = (i: number) => ((b >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6));
    set(8, 8, bit(7));
    set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(n - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, n - 15 + i, bit(i));
    set(8, n - 8, true);
  };
  format(0);
  if (v >= 7) {
    let r = v;
    for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25);
    const b = (v << 12) | r;
    for (let i = 0; i < 18; i++) {
      const dark = ((b >>> i) & 1) === 1;
      const p = n - 11 + (i % 3);
      const q = Math.floor(i / 3);
      set(p, q, dark);
      set(q, p, dark);
    }
  }

  // Data, in a zigzag from the bottom right.
  let i = 0;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let k = 0; k < n; k++)
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = ((right + 1) & 2) === 0 ? n - 1 - k : k;
        if (!fixed[y]![x] && i < words.length * 8) {
          grid[y]![x] = ((words[i >>> 3]! >>> (7 - (i & 7))) & 1) === 1;
          i++;
        }
      }
  }

  // Any mask is valid; the one with the fewest look-alike patterns scans best.
  const MASKS: ((x: number, y: number) => boolean)[] = [
    (x, y) => (x + y) % 2 === 0,
    (_x, y) => y % 2 === 0,
    (x) => x % 3 === 0,
    (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
    (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
    (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
  ];
  const apply = (m: (x: number, y: number) => boolean) => {
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!fixed[y]![x] && m(x, y)) grid[y]![x] = !grid[y]![x];
  };
  let best = 0;
  let least = Infinity;
  MASKS.forEach((m, k) => {
    apply(m);
    format(k);
    const p = penalty(grid);
    if (p < least) [best, least] = [k, p];
    apply(m);
  });
  apply(MASKS[best]!);
  format(best);
  return grid;
}

function penalty(g: boolean[][]): number {
  const n = g.length;
  let p = 0;
  let dark = 0;
  const lines = [(a: number, b: number) => g[a]![b]!, (a: number, b: number) => g[b]![a]!];
  for (const at of lines)
    for (let a = 0; a < n; a++) {
      let run = 1;
      let s = at(a, 0) ? '1' : '0';
      for (let b = 1; b < n; b++) {
        s += at(a, b) ? '1' : '0';
        run = at(a, b) === at(a, b - 1) ? run + 1 : 1;
        if (run === 5) p += 3;
        else if (run > 5) p++;
      }
      for (const pattern of ['10111010000', '00001011101']) for (let i = s.indexOf(pattern); i >= 0; i = s.indexOf(pattern, i + 1)) p += 40;
    }
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      if (g[y]![x]) dark++;
      if (x && y && g[y]![x] === g[y]![x - 1] && g[y]![x] === g[y - 1]![x] && g[y]![x] === g[y - 1]![x - 1]) p += 3;
    }
  return p + Math.floor(Math.abs((dark / (n * n)) * 20 - 10)) * 10;
}
