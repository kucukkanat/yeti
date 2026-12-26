import { describe, expect, it } from 'vitest';
import { fit, isAnimated, stripMp4, stripWebp } from '@/features/media/prepare';
import { contain, limits, poseOver, rest, rubber, zoomAt } from '@/features/media/zoom';

const bytes = (s: string) => new TextEncoder().encode(s);
const join = (...p: Uint8Array[]) => new Uint8Array(p.flatMap((x) => [...x]));
const box = (type: string, body: Uint8Array) => {
  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, body.length + 8);
  return join(size, bytes(type), body);
};

describe('what leaves the phone', () => {
  it('blanks the place in a video and keeps everything else where it was', () => {
    const place = bytes('+59.9139+010.7522/');
    const media = bytes('frames that say meta and udta themselves');
    const file = join(box('ftyp', bytes('isomiso2')), box('mdat', media), box('moov', join(box('mvhd', bytes('head')), box('trak', join(box('tkhd', bytes('t')), box('udta', place))), box('meta', place), box('udta', place))));
    const before = file.slice();
    const out = stripMp4(file);
    const text = new TextDecoder('latin1').decode(out);
    expect(out.length).toBe(before.length);
    expect(text).not.toContain('+59.9139');
    expect(text).toContain('frames that say meta and udta themselves');
    expect(text).toContain('mvhdhead');
    expect(text.match(/free/g)).toHaveLength(3);
  });
  it('survives broken files', () => {
    for (const b of [new Uint8Array(3), box('moov', new Uint8Array([255, 255, 255, 255, 1, 2, 3, 4])), new Uint8Array([0, 0, 0, 1, 109, 111, 111, 118])]) expect(stripMp4(b).length).toBe(b.length);
    expect(stripWebp(bytes('RIFF....WEBP')).length).toBe(12);
  });
  it('drops EXIF and XMP from an animated picture', () => {
    const chunk = (id: string, body: Uint8Array) => {
      const size = new Uint8Array(4);
      new DataView(size.buffer).setUint32(0, body.length, true);
      return join(bytes(id), size, body, new Uint8Array(body.length & 1));
    };
    const file = join(bytes('RIFF\0\0\0\0WEBP'), chunk('VP8X', new Uint8Array([0x02 | 0x0c, 0, 0, 0, 0, 0, 0, 0, 0, 0])), chunk('ANIM', bytes('123456')), chunk('EXIF', bytes('GPS')), chunk('XMP ', bytes('<x/>')));
    expect(isAnimated(file)).toBe(true);
    const out = stripWebp(file);
    const text = new TextDecoder('latin1').decode(out);
    expect(text).not.toMatch(/EXIF|XMP|GPS/);
    expect(text).toContain('ANIM');
    expect(out[20]).toBe(2);
    expect(new DataView(out.buffer).getUint32(4, true)).toBe(out.length - 8);
  });
  it('fits large pictures and leaves small ones', () => {
    expect(fit(4032, 3024)).toEqual({ width: 2048, height: 1536 });
    expect(fit(800, 600)).toEqual({ width: 800, height: 600 });
    expect(fit(20000, 3)).toEqual({ width: 2048, height: 1 });
  });
});

describe('zoom', () => {
  const screen = { width: 390, height: 844 };
  it('keeps the point between the fingers in place', () => {
    const p = zoomAt({ x: 10, y: -20, scale: 1.5 }, 3, { x: 100, y: 50 });
    // The picture coordinate under the fingers, before and after.
    expect((100 - p.x) / 3).toBeCloseTo((100 - 10) / 1.5);
    expect((50 - p.y) / 3).toBeCloseTo((50 + 20) / 1.5);
  });
  it('comes to rest without gaps at the edges', () => {
    const size = contain({ width: 1440, height: 1000 }, screen);
    expect(size.width).toBe(390);
    expect(rest({ x: 900, y: 40, scale: 2 }, size, screen)).toEqual({ x: 195, y: 0, scale: 2 });
    expect(rest({ x: 30, y: 30, scale: 0.6 }, size, screen)).toEqual({ x: 0, y: 0, scale: 1 });
    expect(rest({ x: 0, y: 0, scale: 9 }, size, screen).scale).toBe(5);
    expect(limits(size, 1, screen)).toEqual({ x: 0, y: 0 });
  });
  it('resists beyond the edge but always moves', () => {
    expect(rubber(50, 100)).toBe(50);
    expect(rubber(200, 100)).toBeGreaterThan(rubber(150, 100));
    expect(rubber(5000, 100)).toBeLessThan(191);
    expect(rubber(-200, 100)).toBe(-rubber(200, 100));
  });
  it('starts over its thumbnail', () => {
    expect(poseOver({ left: 78, top: 465, width: 292, height: 203 }, { width: 390, height: 270 }, screen)).toMatchObject({ x: 29, y: 144.5 });
  });
});
