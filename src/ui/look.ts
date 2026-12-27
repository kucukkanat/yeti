import type { Clip } from './mascot-clips.ts';

/** What he wears: by the season, or something chosen in the wardrobe. `gold` is his scarf in gold. */
export const WEAR = ['auto', 'scarf', 'beanie', 'helmet', 'gold'] as const;
export type Wear = (typeof WEAR)[number];
export type Outfit = 'spring' | 'summer' | 'autumn' | 'beanie' | 'helmet';

const DAY = 86400_000;
/** Time zones south of the equator, with most of the people who live there. */
const SOUTH = /^(Australia|Antarctica)\/|^Pacific\/(Auckland|Chatham|Fiji|Tongatapu|Apia|Noumea)|^America\/(Argentina|Buenos_Aires|Sao_Paulo|Bahia|Santiago|Punta_Arenas|Montevideo|Asuncion|La_Paz|Lima|Cuiaba|Campo_Grande)|^Africa\/(Johannesburg|Harare|Maputo|Windhoek|Gaborone|Lusaka|Maseru|Mbabane)|^Indian\/(Mauritius|Antananarivo|Reunion)/;
const zone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone ?? '';
  } catch {
    return '';
  }
};
/** Winter is his scarf, so it has no outfit. */
export function season(at: Date, tz: string): 'spring' | 'summer' | 'autumn' | undefined {
  const m = (at.getMonth() + (SOUTH.test(tz) ? 6 : 0)) % 12;
  return ([undefined, 'spring', 'summer', 'autumn'] as const)[Math.floor(((m + 1) % 12) / 3)];
}
export function outfit(wear: Wear, at = new Date(), tz = zone()): Outfit | undefined {
  if (wear === 'auto') return season(at, tz);
  return wear === 'beanie' || wear === 'helmet' ? wear : undefined;
}

/** Whoever starts here gets a little one, who is grown up after this long. */
export const GROWN = 21 * DAY;
/** How much larger than in his clips the little one is drawn, or undefined once he is grown up. There he is a bit over half as tall as the big one. */
export function little(account: { made?: boolean; createdAt: number } | null | undefined, now = Date.now()): number | undefined {
  if (!account?.made) return undefined;
  const age = Math.max(0, now - account.createdAt) / GROWN;
  return age < 1 ? 1 + 0.4 * age : undefined;
}

/** Clips that come in every outfit. */
const DRESSED: readonly Clip[] = ['idle', 'thumbsup', 'book', 'read', 'found', 'toss'];
/** What the little one does instead. Whatever is not here is work for the big one. */
const LITTLE: Partial<Record<Clip, Clip>> = { idle: 'babyidle', sleep: 'babyidle', thumbsup: 'babyup', celebrate: 'babyup', startled: 'babyup', puzzled: 'babyup', babysteps: 'babysteps' };
export interface Look {
  outfit?: Outfit | undefined;
  little?: boolean;
}
/**
 * Which clip is really played. `first` is what he is there for: he is dressed, or little, only where every clip he
 * flows into is too, because clothes must not come and go.
 */
export function casting(first: Clip, look: Look, there: (c: Clip) => boolean): (c: Clip) => Clip {
  if (look.little && LITTLE[first] && there('babyidle') && there('babyup')) return (c) => LITTLE[c] ?? 'babyidle';
  const { outfit } = look;
  const as = (c: Clip) => `${c}_${outfit!}` as Clip;
  if (outfit && DRESSED.includes(first) && there(as('idle')) && there(as('thumbsup')) && there(as(first))) {
    // Startled or beside himself with joy he has no such clothes for; the thumb says enough.
    return (c) => (DRESSED.includes(c) ? (there(as(c)) ? as(c) : c) : as('thumbsup'));
  }
  return (c) => c;
}

/** Red things that are not his scarf, and the other characters. */
const PLAIN: readonly Clip[] = ['chest', 'bury', 'dig', 'treasure', 'carpet', 'post', 'nomail', 'grump', 'topple'];
export const tinted = (c: Clip) => !PLAIN.includes(c);
/** The scarf as it was rendered. */
const RED = [196, 72, 40] as const;
export type Rgb = readonly [number, number, number];
export const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as unknown as Rgb;
export const GOLD: Rgb = [227, 169, 43];
/**
 * Dyes his scarf, in place. A pixel moves as far as it is red, so the edges, where scarf and fur share a pixel,
 * come along without a rim. Skin, tongue, pencil and glasses have another hue.
 */
export function dye(px: Uint8ClampedArray, to: Rgb) {
  const [tr, tg, tb] = [to[0] - RED[0], to[1] - RED[1], to[2] - RED[2]];
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i]!;
    const g = px[i + 1]!;
    const b = px[i + 2]!;
    const d = r - b;
    if (r <= g || d * 10 <= r || !px[i + 3]) continue;
    const hue = (g - b) / d;
    if (hue <= 0.03 || hue >= 0.42) continue;
    const k = Math.min(1, (d / r - 0.1) / 0.55) * Math.min(1, (0.42 - hue) / 0.08, (hue - 0.03) / 0.07) * (r / RED[0]);
    px[i] = r + k * tr;
    px[i + 1] = g + k * tg;
    px[i + 2] = b + k * tb;
  }
}

/** Where the easel's canvas is in the picture, as parts of its width and height. The app puts a real picture there. */
export const EASEL = { x: 0.004, y: 0.373, w: 0.427, h: 0.402 };
