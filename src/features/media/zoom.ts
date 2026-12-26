/** Geometry of one picture on the screen. Positions are relative to the centre of the screen. */
export interface Pose {
  x: number;
  y: number;
  scale: number;
}
export interface Box {
  width: number;
  height: number;
}
export const MAX_ZOOM = 5;

/** Size of a picture when it is shown whole. Small ones are not blown up beyond twice their size. */
export function contain(media: Box, screen: Box): Box {
  const k = Math.min(screen.width / media.width, screen.height / media.height, 2);
  return { width: media.width * k, height: media.height * k };
}
/** Zooms so the point under the fingers stays under the fingers. */
export function zoomAt(p: Pose, scale: number, at: { x: number; y: number }): Pose {
  const k = scale / p.scale;
  return { scale, x: at.x - (at.x - p.x) * k, y: at.y - (at.y - p.y) * k };
}
/** How far a picture may be moved from the centre before its edge comes into view. */
export function limits(size: Box, scale: number, screen: Box) {
  return { x: Math.max(0, (size.width * scale - screen.width) / 2), y: Math.max(0, (size.height * scale - screen.height) / 2) };
}
export const clamp = (v: number, max: number) => Math.max(-max, Math.min(max, v));
/** Past the limit it still follows, but less and less. */
export function rubber(v: number, max: number, give = 90): number {
  const over = Math.abs(v) - max;
  return over <= 0 ? v : Math.sign(v) * (max + give * (1 - Math.exp(-over / (give * 1.6))));
}
/** Where a finished pinch or pan comes to rest. */
export function rest(p: Pose, size: Box, screen: Box): Pose {
  const scale = Math.max(1, Math.min(MAX_ZOOM, p.scale));
  const q = scale === p.scale ? p : zoomAt(p, scale, { x: 0, y: 0 });
  const l = limits(size, scale, screen);
  return { scale, x: clamp(q.x, l.x), y: clamp(q.y, l.y) };
}
/** Pose that makes a whole picture cover a cropped thumbnail. */
export function poseOver(thumb: { left: number; top: number; width: number; height: number }, size: Box, screen: Box): Pose {
  return {
    scale: Math.max(thumb.width / size.width, thumb.height / size.height),
    x: thumb.left + thumb.width / 2 - screen.width / 2,
    y: thumb.top + thumb.height / 2 - screen.height / 2,
  };
}
