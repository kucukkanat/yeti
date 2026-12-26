import { describe, expect, it } from 'vitest';
import { Spring, SPRINGS, type SpringName } from '@/ui/motion/spring';

const run = (s: Spring, ms = 3000, frame = 16) => {
  const path: number[] = [];
  for (let t = 0; t < ms && !s.settled; t += frame) {
    s.step(frame);
    path.push(s.value);
  }
  return path;
};
describe('Spring', () => {
  it.each(Object.keys(SPRINGS) as SpringName[])('%s arrives exactly, within a second or so', (name) => {
    const s = new Spring(0, 0.1);
    s.to(100, name);
    const path = run(s);
    expect(s.value).toBe(100);
    expect(path.length * 16).toBeLessThan(1300);
  });
  it('bouncy overshoots, snappy hardly does', () => {
    const peak = (name: SpringName) => {
      const s = new Spring(0, 0.1);
      s.to(100, name);
      return Math.max(...run(s));
    };
    expect(peak('bouncy')).toBeGreaterThan(110);
    expect(peak('snappy')).toBeLessThan(102);
  });
  it('keeps its speed when redirected and takes over speed from a finger', () => {
    const s = new Spring(0, 0.1);
    s.to(100, 'snappy');
    s.step(48);
    const v = s.velocity;
    s.to(0, 'snappy');
    expect(s.velocity).toBe(v);
    s.to(0, 'snappy', 900);
    expect(s.velocity).toBe(900);
    run(s);
    expect(s.value).toBe(0);
  });
  it('stays stable when frames are dropped', () => {
    const s = new Spring(0, 0.1);
    s.to(100, 'bouncy');
    for (const x of run(s, 5000, 400)) expect(Math.abs(x)).toBeLessThan(200);
    expect(s.value).toBe(100);
  });
});
