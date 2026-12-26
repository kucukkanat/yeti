/** The ids people see and share (NIP-19), without the libraries behind them: those are only needed where keys are used. */
const ABC = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

function checksum(prefix: string, data: number[]): number {
  let c = 1;
  const add = (v: number) => {
    const top = c >>> 25;
    c = ((c & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) c ^= GEN[i]!;
  };
  for (const x of prefix) add(x.charCodeAt(0) >> 5);
  add(0);
  for (const x of prefix) add(x.charCodeAt(0) & 31);
  data.forEach(add);
  return c;
}
/** Regroups bits. Null when what is left over is not empty padding. */
function regroup(data: Iterable<number>, from: number, to: number, pad: boolean): number[] | null {
  const out: number[] = [];
  let value = 0;
  let bits = 0;
  for (const d of data) {
    value = ((value << from) | d) & 0xfff;
    bits += from;
    while (bits >= to) {
      bits -= to;
      out.push((value >> bits) & ((1 << to) - 1));
    }
  }
  const rest = (value << (to - bits)) & ((1 << to) - 1);
  if (pad) {
    if (bits) out.push(rest);
  } else if (bits >= from || rest) return null;
  return out;
}

function encode(prefix: string, bytes: Iterable<number>): string {
  const data = regroup(bytes, 8, 5, true)!;
  const sum = checksum(prefix, [...data, 0, 0, 0, 0, 0, 0]) ^ 1;
  return `${prefix}1${[...data, ...[5, 4, 3, 2, 1, 0].map((i) => (sum >>> (5 * i)) & 31)].map((x) => ABC[x]).join('')}`;
}
/** Lower case only. Null for anything damaged. */
function decode(s: string): { prefix: string; bytes: number[] } | null {
  const at = s.lastIndexOf('1');
  if (at < 1 || s.length - at < 7) return null;
  const prefix = s.slice(0, at);
  const data = Array.from(s.slice(at + 1), (c) => ABC.indexOf(c));
  if (data.includes(-1) || checksum(prefix, data) !== 1) return null;
  const bytes = regroup(data.slice(0, -6), 5, 8, false);
  return bytes && { prefix, bytes };
}

/** Whether every letter is as it was written: what comes from paper may have a slip in it. */
export const intact = (s: string) => !!decode(s);

const hex = (b: ArrayLike<number>) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
function unhex(s: string): number[] {
  if (!/^([0-9a-f]{2})*$/i.test(s)) throw new Error('Not an id.');
  return (s.match(/../g) ?? []).map((x) => parseInt(x, 16));
}
const utf8 = (s: string) => [...new TextEncoder().encode(s)];
const text = (b: number[]) => new TextDecoder().decode(new Uint8Array(b));
const four = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

type Part = [type: number, bytes: number[]];
const pack = (parts: Part[]) => parts.flatMap(([t, b]) => (b.length > 255 ? [] : [t, b.length, ...b]));
function unpack(b: number[]): Map<number, number[][]> {
  const out = new Map<number, number[][]>();
  for (let i = 0; i + 1 < b.length; ) {
    const [t, n] = [b[i]!, b[i + 1]!];
    const value = b.slice(i + 2, i + 2 + n);
    if (value.length < n) throw new Error('Cut off.');
    out.set(t, [...(out.get(t) ?? []), value]);
    i += 2 + n;
  }
  return out;
}

export const npubEncode = (pubkey: string) => encode('npub', unhex(pubkey));
export const nprofileEncode = (p: { pubkey: string; relays?: string[] }) => encode('nprofile', pack([[0, unhex(p.pubkey)], ...(p.relays ?? []).map((r): Part => [1, utf8(r)])]));
export const neventEncode = (e: { id: string; relays?: string[]; author?: string; kind?: number }) =>
  encode(
    'nevent',
    pack([[0, unhex(e.id)], ...(e.relays ?? []).map((r): Part => [1, utf8(r)]), ...(e.author ? [[2, unhex(e.author)] as Part] : []), ...(e.kind === undefined ? [] : [[3, four(e.kind)] as Part])]),
  );
export const naddrEncode = (a: { identifier: string; pubkey: string; kind: number; relays?: string[] }) =>
  encode('naddr', pack([[0, utf8(a.identifier)], ...(a.relays ?? []).map((r): Part => [1, utf8(r)]), [2, unhex(a.pubkey)], [3, four(a.kind)]]));

export type Decoded =
  | { type: 'npub' | 'note'; id: string }
  | { type: 'nprofile'; pubkey: string; relays: string[] }
  | { type: 'nevent'; id: string; relays: string[]; author?: string }
  | { type: 'naddr'; identifier: string; pubkey: string; kind: number; relays: string[] };

/** Null for anything that is not one of these, damaged or incomplete. */
export function decodeId(s: string): Decoded | null {
  const d = decode(s);
  if (!d) return null;
  const { prefix, bytes } = d;
  if (prefix === 'npub' || prefix === 'note') return bytes.length === 32 ? { type: prefix, id: hex(bytes) } : null;
  let parts;
  try {
    parts = unpack(bytes);
  } catch {
    return null;
  }
  const first = (t: number) => parts.get(t)?.[0];
  const id = (t: number) => {
    const b = first(t);
    return b?.length === 32 ? hex(b) : undefined;
  };
  const relays = (parts.get(1) ?? []).map(text);
  const main = id(0);
  const author = id(2);
  if (prefix === 'nprofile') return main ? { type: prefix, pubkey: main, relays } : null;
  if (prefix === 'nevent') return !main || (first(2) && !author) ? null : { type: prefix, id: main, relays, ...(author ? { author } : {}) };
  if (prefix !== 'naddr') return null;
  const name = first(0);
  const kind = first(3);
  return name && author && kind?.length === 4 ? { type: prefix, identifier: text(name), pubkey: author, kind: parseInt(hex(kind), 16), relays } : null;
}
