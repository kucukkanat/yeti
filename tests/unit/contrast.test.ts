import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AUTHOR_COLORS, shadeOf } from '@/ui/colors';

const css = readFileSync('src/ui/tokens.css', 'utf8');
function tokens(mode: string, theme: string) {
  const start = css.indexOf(`:root[data-mode='${mode}'][data-theme='${theme}'] {`);
  const block = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries([...block.matchAll(/--([\w-]+): (.+);/g)].map((m) => [m[1]!, m[2]!]));
}
type RGBA = [number, number, number, number];
const parse = (c: string): RGBA => {
  const h = /^#(..)(..)(..)$/.exec(c);
  if (h) return [parseInt(h[1]!, 16), parseInt(h[2]!, 16), parseInt(h[3]!, 16), 1];
  const r = /rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)/.exec(c);
  if (!r) throw new Error(`not a colour: ${c}`);
  return [Number(r[1]), Number(r[2]), Number(r[3]), Number(r[4])];
};
const over = (top: string, under: string): RGBA => {
  const [a, b] = [parse(top), parse(under)];
  return [0, 1, 2].map((i) => a[i]! * a[3] + b[i]! * (1 - a[3])).concat(1) as RGBA;
};
const lum = (c: RGBA) => {
  const [r, g, b] = c.slice(0, 3).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: RGBA, b: RGBA) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
};

describe.each([['deck', 'light'], ['deck', 'dark'], ['perched', 'light'], ['perched', 'dark']])('%s %s', (mode, theme) => {
  const t = tokens(mode, theme);
  const surfaces = ['bg', 'bg-push', ...(t['card'] === 'transparent' ? [] : ['card'])];
  const pairs: [string, string][] = [
    ...surfaces.flatMap((s): [string, string][] => ['fg', 'muted', 'link', 'like', 'danger'].map((f) => [f, s])),
    ['fg', 'bg-sheet'], ['on-accent', 'accent'], ['on-soft', 'soft'], ['danger', 'soft'], ['on-field', 'field'], ['on-toast', 'toast'],
    ['nav-on', 'nav-blob'], ['on-compose', 'compose'], ['on-mine', 'mine'], ['on-theirs', 'theirs'],
    ...(t['header'] ? ([['on-header', 'header']] as [string, string][]) : []),
  ];
  it.each(pairs)('%s on %s', (fg, bg) => expect(ratio(parse(t[fg]!), parse(t[bg]!))).toBeGreaterThanOrEqual(4.5));
  if (mode === 'deck')
    it('text, counts and likes on every author colour', () => {
      for (const c of AUTHOR_COLORS.flatMap((x) => [x, shadeOf(x)])) {
        const tint = theme === 'light' ? c.light : c.dark;
        for (const f of ['fg', 'muted', 'link-on-tint']) expect(ratio(parse(t[f]!), parse(tint)), `${f} on ${tint}`).toBeGreaterThanOrEqual(4.5);
        for (const f of ['fg', 'like', 'link', 'link-on-tint']) expect(ratio(parse(t[f]!), over(t['chip']!, tint)), `${f} on chip ${tint}`).toBeGreaterThanOrEqual(4.5);
      }
    });
});
