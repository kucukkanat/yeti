import { useEffect, useRef, useState } from 'react';
import type { Media } from '../nostr/content.ts';
import { Pressable } from './controls.tsx';
import { Icon } from './Icon.tsx';
import css from './Media.module.css';

/** Starting one video stops the others. */
let playing: HTMLVideoElement | null = null;

/**
 * Inline video. Nothing beyond the first frame loads until someone presses play, and it stops when it
 * leaves the screen. `full` is for the viewer, where it starts by itself with the system controls.
 */
export function VideoPlayer({ media, full = false, active = true }: { media: Media; full?: boolean; active?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [started, setStarted] = useState(full);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (!active) return v.pause();
    if (full) void v.play().catch(() => undefined);
    const o = new IntersectionObserver(([e]) => {
      if (e && !e.isIntersecting) v.pause();
    });
    o.observe(v);
    return () => {
      o.disconnect();
      v.pause();
    };
  }, [active, full]);
  if (failed) return <span className={css['failed']}>{media.alt || 'This video cannot be played here'}</span>;
  return (
    <>
      <video
        ref={ref}
        // The fragment makes iOS draw the first frame instead of a black box.
        src={`${media.url}#t=0.001`}
        playsInline
        preload="metadata"
        controls={started}
        loop={full}
        aria-label={media.alt ?? 'Video'}
        style={full ? { objectFit: 'contain' } : undefined}
        onClick={(e) => e.stopPropagation()}
        onPlay={(e) => {
          if (playing && playing !== e.currentTarget) playing.pause();
          playing = e.currentTarget;
        }}
        onError={() => setFailed(true)}
      />
      {!started && (
        <Pressable
          className={css['play']}
          aria-label={media.alt ? `Play video: ${media.alt}` : 'Play video'}
          onClick={(e) => {
            e.stopPropagation();
            setStarted(true);
            void ref.current?.play().catch(() => undefined);
          }}
        >
          <span>
            <Icon name="play" size={30} filled />
          </span>
        </Pressable>
      )}
    </>
  );
}
