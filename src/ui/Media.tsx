import { useEffect, useRef, useState } from 'react';
import type { Media as MediaItem } from '../nostr/content.ts';
import { Pressable } from './controls.tsx';
import { openMedia } from './media-opener.ts';
import { VideoPlayer } from './VideoPlayer.tsx';
import css from './Media.module.css';

function Blur({ hash }: { hash: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    // Not every note has one, so its reader comes along with the first that does.
    void import('blurhash').then(({ decode, isBlurhashValid }) => {
      const c = ref.current?.getContext('2d');
      if (!c || !isBlurhashValid(hash).result) return;
      c.putImageData(new ImageData(new Uint8ClampedArray(decode(hash, 32, 32)), 32, 32), 0, 0);
    }, () => undefined);
  }, [hash]);
  return <canvas ref={ref} width={32} height={32} aria-hidden="true" />;
}

function Item({ item, onOpen, single, more = 0 }: { item: MediaItem; onOpen: (from: HTMLElement) => void; single: boolean; more?: number }) {
  const [state, setState] = useState<'loading' | 'loaded' | 'failed'>('loading');
  // Space is taken before anything loads. Extreme shapes are cropped in the feed and whole when opened.
  const ratio = item.width && item.height ? Math.min(2.4, Math.max(0.7, item.width / item.height)) : 4 / 3;
  const style = single ? { aspectRatio: ratio } : undefined;
  if (item.kind === 'video')
    return (
      <span className={css['item']} style={style} data-noswipe="">
        {item.blurhash && <Blur hash={item.blurhash} />}
        <VideoPlayer media={item} />
      </span>
    );
  const body = (
    <>
      {item.blurhash && state !== 'loaded' && <Blur hash={item.blurhash} />}
      {state === 'failed' ? (
        <span className={css['failed']}>{item.alt || 'This picture is not available'}</span>
      ) : (
        <img
          src={item.url}
          alt={item.alt ?? ''}
          loading="lazy"
          decoding="async"
          draggable={false}
          data-loaded={state === 'loaded' ? '' : undefined}
          onLoad={() => setState('loaded')}
          onError={() => setState('failed')}
        />
      )}
    </>
  );
  return (
    <Pressable
      className={css['item']}
      style={style}
      aria-label={more ? `Open picture, ${more} more` : item.alt ? `Open picture: ${item.alt}` : 'Open picture'}
      onClick={(e) => {
        e.stopPropagation();
        onOpen(e.currentTarget);
      }}
    >
      {body}
      {more > 0 && <span className={css['more']}>+{more}</span>}
    </Pressable>
  );
}

/** Pictures and videos of a note. Never shifts the layout. A tap opens the viewer unless `onOpen` does something else. `fill` makes it take the height of its parent. */
export function MediaGrid({ media, onOpen, fill = false }: { media: MediaItem[]; onOpen?: (index: number) => void; fill?: boolean }) {
  if (!media.length) return null;
  const single = media.length === 1;
  return (
    <div className={[css['grid'], !single && css['many'], fill && css['fill']].filter(Boolean).join(' ')}>
      {media.slice(0, 5).map((m, i) => (
        <Item key={m.url} item={m} single={single && !fill} more={i === 4 ? media.length - 5 : 0} onOpen={(from) => (onOpen ? onOpen(i) : openMedia(media, i, from))} />
      ))}
    </div>
  );
}
