import { calm, onFrame } from './spring.ts';

interface Bit {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  spin: number;
  angle: number;
  life: number;
  color: string;
  heart: boolean;
}
const MAX = 120;
let canvas: HTMLCanvasElement | undefined;
let bits: Bit[] = [];
let stop: (() => void) | undefined;
const HEART = 'M0 7S-8 2-8-3.700A4.300 4.300 0 0 1 0-6A4.300 4.300 0 0 1 8-3.700C8 2 0 7 0 7z';
let heart: Path2D | undefined;

function draw(ms: number): boolean {
  const c = canvas!;
  const g = c.getContext('2d')!;
  const t = ms / 1000;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, c.width, c.height);
  const ratio = c.width / innerWidth;
  bits = bits.filter((b) => (b.life -= t * 1.5) > 0);
  for (const b of bits) {
    b.vy += 900 * t;
    b.vx *= 1 - 1.8 * t;
    b.x += b.vx * t;
    b.y += b.vy * t;
    b.angle += b.spin * t;
    const s = b.size * Math.min(1, b.life * 2.4) * ratio;
    g.setTransform(Math.cos(b.angle) * s, Math.sin(b.angle) * s, -Math.sin(b.angle) * s, Math.cos(b.angle) * s, b.x * ratio, b.y * ratio);
    g.fillStyle = b.color;
    if (b.heart) g.fill((heart ??= new Path2D(HEART)));
    else {
      g.beginPath();
      g.arc(0, 0, 4, 0, 7);
      g.fill();
    }
  }
  if (bits.length) return true;
  c.remove();
  stop = undefined;
  return false;
}

/** Throws a handful of small hearts and dots from a point on the screen. One shared canvas, gone when they land. */
export function burst(x: number, y: number, colors: string[], count = 16) {
  if (calm()) return;
  canvas ??= document.createElement('canvas');
  const ratio = Math.min(2, devicePixelRatio);
  if (!stop) {
    canvas.width = innerWidth * ratio;
    canvas.height = innerHeight * ratio;
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:50';
    document.body.append(canvas);
  }
  for (let i = 0; i < count && bits.length < MAX; i++) {
    const a = (i / count) * Math.PI * 2 + Math.random() * 0.5;
    const speed = 170 + Math.random() * 260;
    bits.push({ x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed - 190, size: 0.7 + Math.random() * 0.9, spin: (Math.random() - 0.5) * 9, angle: (Math.random() - 0.5) * 0.8, life: 0.8 + Math.random() * 0.4, color: colors[i % colors.length]!, heart: i % 3 !== 2 });
  }
  stop ??= onFrame(draw);
}
