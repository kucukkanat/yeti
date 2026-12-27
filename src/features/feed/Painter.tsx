import { EASEL, Mascot } from '@/ui';
import css from './compose.module.css';
import type { Attachment } from './pictures';

const SIZE = 250;
/** Strokes from side to side, a little lower each time. Fractions of the canvas. */
function strokes(done: number): string {
  if (done >= 1) return 'none';
  const y = done * 100;
  const tip = 9;
  const pts = Array.from({ length: 9 }, (_, i) => `${((8 - i) / 8) * 100}% ${Math.max(0, y + (i % 2 ? tip : -tip * 0.4) * Math.min(1, done * 8)).toFixed(1)}%`);
  return `polygon(0% 0%, 100% 0%, ${pts.join(', ')})`;
}

/** While pictures are on their way he paints them. How much there is on the canvas is how much has arrived. */
export function Painter({ pictures, progress }: { pictures: Attachment[]; progress: number }) {
  const at = Math.min(pictures.length - 1, Math.floor(progress * pictures.length));
  const p = pictures[at]!;
  const style = { clipPath: strokes(progress * pictures.length - at) };
  return (
    <div className={css['painter']}>
      <div className={css['studio']} style={{ width: SIZE }} aria-hidden="true">
        <Mascot pose="paint" size={SIZE} pokeable={false} />
        <div className={css['canvas']} style={{ left: `${EASEL.x * 100}%`, top: `${EASEL.y * 100}%`, width: `${EASEL.w * 100}%`, height: `${EASEL.h * 100}%` }}>
          {p.kind === 'video' ? <video key={p.id} src={`${p.preview}#t=0.001`} muted playsInline preload="metadata" style={style} /> : <img key={p.id} src={p.preview} alt="" style={style} />}
        </div>
      </div>
      <p role="status">{pictures.length > 1 ? `Sending ${at + 1} of ${pictures.length}` : p.kind === 'video' ? 'Sending your video' : 'Sending your picture'}</p>
    </div>
  );
}
