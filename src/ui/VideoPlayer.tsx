import { useEffect, useRef, useState } from 'react';
import type { Media } from '../nostr/content.ts';
import { Pressable } from './controls.tsx';
import { Icon } from './Icon.tsx';
import css from './Media.module.css';

/** How far outside the screen a video is made ready, in pixels. */
const AHEAD = 600;

function scrollerOf(el: Element): Element | null {
  let p = el.parentElement;
  while (p && !/auto|scroll/.test(getComputedStyle(p).overflowY)) p = p.parentElement;
  return p;
}

/** Starting one video stops the others. */
let playing: HTMLVideoElement | null = null;

/**
 * Inline video. Nothing beyond the first frame loads until someone presses play, and it stops when it
 * leaves the screen. Phones can only hold a few videos at a time and refuse the rest, so one that is far away lets go.
 * `full` is for the viewer, where it starts by itself with the system controls.
 */
export function VideoPlayer({ media, full = false, active = true }: { media: Media; full?: boolean; active?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [started, setStarted] = useState(full);
  const [near, setNear] = useState(full);
  /** One more try, straight from where the server sends us. After that the person decides. */
  const [tries, setTries] = useState(0);
  const [direct, setDirect] = useState<string>();
  const failed = tries > 1;
  const wanted = useRef(full);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (!active) return v.pause();
    if (full) void v.play().catch(() => undefined);
    const o = new IntersectionObserver((all) => {
      if (!all.at(-1)!.isIntersecting) v.pause();
    });
    o.observe(v);
    // A margin only counts from the element that scrolls.
    const root = scrollerOf(v);
    const ready = full ? undefined : new IntersectionObserver((all) => setNear(all.at(-1)!.isIntersecting), { root, rootMargin: `${AHEAD}px` });
    ready?.observe(v);
    return () => {
      o.disconnect();
      ready?.disconnect();
      v.pause();
    };
  }, [active, full]);
  // The fragment makes iOS draw the first frame instead of a black box.
  const src = near && !failed ? (direct ?? `${media.url}#t=0.001`) : undefined;
  const before = useRef(src);
  useEffect(() => {
    const v = ref.current;
    if (!v || before.current === src) return;
    const had = before.current;
    before.current = src;
    // Taking the address away does not free anything by itself.
    if (!src && had) v.load();
    if (src && wanted.current) void v.play().catch(() => undefined);
  }, [src]);
  const trouble = () => {
    if (!src) return;
    if (tries) return setTries(2);
    // Media servers often pass us on to another address, which some phones do not follow reliably for video.
    void fetch(media.url, { method: 'HEAD', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(6000) })
      .then(
        (r) => (r.ok && r.url ? r.url : media.url),
        () => media.url,
      )
      .then((url) => {
        setDirect(url);
        setTries(1);
      });
  };
  return (
    <>
      <video
        ref={ref}
        {...(src ? { src } : {})}
        playsInline
        preload="metadata"
        controls={started}
        loop={full}
        aria-label={media.alt ?? 'Video'}
        style={full ? { objectFit: 'contain' } : undefined}
        onClick={(e) => e.stopPropagation()}
        onPause={() => (wanted.current = false)}
        onPlay={(e) => {
          wanted.current = true;
          if (playing && playing !== e.currentTarget) playing.pause();
          playing = e.currentTarget;
        }}
        onError={trouble}
      />
      {failed && (
        <span className={css['failed']} onClick={(e) => e.stopPropagation()}>
          <span className={css['sorry']}>
            {media.alt || 'This video did not load'}
            <Pressable
              className={css['again']}
              onClick={() => {
                wanted.current = true;
                setStarted(true);
                setDirect(undefined);
                setTries(0);
              }}
            >
              Try again
            </Pressable>
            <a href={media.url} target="_blank" rel="noopener noreferrer">
              Open the file
            </a>
          </span>
        </span>
      )}
      {!started && !failed && (
        <Pressable
          className={css['play']}
          aria-label={media.alt ? `Play video: ${media.alt}` : 'Play video'}
          onClick={(e) => {
            e.stopPropagation();
            setStarted(true);
            wanted.current = true;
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
