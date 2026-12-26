const RADIUS = 110;
export const SIZE = 58;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Where the buttons go: an arc above the finger, below it near the top, leaning towards the middle of the screen. */
export function fanPoints(x: number, y: number, n: number, width: number, height: number): [number, number][] {
  const m = SIZE / 2 + 12;
  // Near an edge the arc starts further in, or its buttons would pile up there.
  const ox = clamp(x, 92, width - 92);
  const oy = clamp(y, 70, height - 92);
  const up = oy > 190 ? -1 : 1;
  const lean = ((width / 2 - ox) / (width / 2)) * 0.8;
  return Array.from({ length: n }, (_, i) => {
    const a = lean + (i - (n - 1) / 2) * 0.66;
    return [clamp(ox + Math.sin(a) * RADIUS, m, width - m), clamp(oy + up * Math.cos(a) * RADIUS, m, height - m)];
  });
}
