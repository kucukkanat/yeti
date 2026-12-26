import type { CSSProperties } from 'react';

/** Colour families for people. `light` and `dark` are backgrounds that carry --fg text; `body` is for avatars. */
export const AUTHOR_COLORS = [
  { light: '#8CE0BC', dark: '#0F4533', body: '#2F7D5B' },
  { light: '#9AD4FF', dark: '#143B66', body: '#3B57D9' },
  { light: '#FFB3D4', dark: '#5A1D42', body: '#D6336C' },
  { light: '#FF9F7D', dark: '#6A2A17', body: '#9C300F' },
  { light: '#C9B8FF', dark: '#38296F', body: '#6741D9' },
  { light: '#F4D35E', dark: '#4C3B0C', body: '#0B7285' },
  { light: '#B6E388', dark: '#2A4714', body: '#4D7C0F' },
  { light: '#8ADFE3', dark: '#0D464C', body: '#0E7490' },
] as const;

export function authorColor(pubkey: string) {
  const n = parseInt(pubkey.slice(0, 6), 16) || 0;
  return AUTHOR_COLORS[n % AUTHOR_COLORS.length]!;
}

/** A shade next to `light` and `dark`, for two cards of one colour in a row. */
export const shadeOf = (c: { light: string; dark: string }) => ({ light: mix(c.light, 255, 0.42), dark: mix(c.dark, 0, 0.38) });
function mix(hex: string, to: number, share: number) {
  return `#${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - share) + to * share).toString(16).padStart(2, '0')).join('')}`;
}

/** `<div {...authorTint(pubkey)}>` makes var(--tint) that person's background in the current theme. */
export function authorTint(pubkey: string, shaded = false): { 'data-author': ''; style: CSSProperties } {
  const own = authorColor(pubkey);
  const c = shaded ? shadeOf(own) : own;
  return { 'data-author': '', style: { '--tint-light': c.light, '--tint-dark': c.dark } as CSSProperties };
}
