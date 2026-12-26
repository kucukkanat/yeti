import { memo, useEffect, useRef, useState } from 'react';
import { useProfile } from '../nostr/hooks.ts';
import { blink } from './blink.ts';
import css from './Avatar.module.css';

/** One mascot, a flock of people: anyone without a picture gets a yeti of their own, chosen by their public key. */
const FLOCK = 24;
const which = (pubkey: string) => (parseInt(pubkey.slice(6, 12), 16) || 0) % FLOCK;
export const flockImage = (pubkey: string) => `${import.meta.env.BASE_URL}flock/${String(which(pubkey)).padStart(2, '0')}.webp`;

/** Closed eyes for the whole flock are one small sheet, six across. Everyone blinks in their own time. */
function Lids({ pubkey }: { pubkey: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const n = which(pubkey);
  const own = parseInt(pubkey.slice(12, 16), 16) || 0;
  useEffect(() => {
    const every = 3400 + (own % 37) * 100;
    return blink(ref.current!, every, (((own % 61) * 100) % every) / every);
  }, [own]);
  return <span ref={ref} className={css['lids']} style={{ backgroundImage: `url(${import.meta.env.BASE_URL}flock/lids.webp)`, backgroundPosition: `${(n % 6) * 20}% ${(Math.floor(n / 6) * 100) / 3}%` }} />;
}

/** Addresses that did not work in this session. There is no point in asking for every note again. */
const dead = new Set<string>();

interface Props {
  pubkey: string;
  size?: number;
  /** Sits on an edge: no frame, flat at the bottom. */
  perched?: boolean;
}
/** Decorative: put the person's name in the surrounding control or text. */
export const Avatar = memo(function Avatar({ pubkey, size = 46, perched = false }: Props) {
  const { picture } = useProfile(pubkey);
  const [broken, setBroken] = useState<string>();
  /** The picture that has loaded, or that takes so long that a yeti steps in for it. */
  const [state, setState] = useState<{ src: string; is: 'loaded' | 'slow' }>();
  const src = broken === picture || (picture && dead.has(picture)) ? undefined : picture;
  const settled = !src || state?.src === src;
  useEffect(() => {
    if (settled) return;
    const t = setTimeout(() => setState({ src, is: 'slow' }), 1500);
    return () => clearTimeout(t);
  }, [src, settled]);
  const standIn = src && state?.src === src && state.is === 'slow' ? { backgroundImage: `url(${flockImage(pubkey)})`, backgroundSize: 'cover' } : undefined;
  return (
    <span className={perched ? css['perched'] : css['round']} style={{ width: size, height: size, ...standIn }} data-avatar={src ? 'photo' : 'yeti'} data-who={pubkey}>
      <img
        key={src ?? 'yeti'}
        src={src ?? flockImage(pubkey)}
        alt=""
        loading="lazy"
        decoding="async"
        draggable={false}
        onLoad={src ? () => setState({ src, is: 'loaded' }) : undefined}
        onError={src ? () => (dead.add(src), setBroken(src)) : (e) => (e.currentTarget.style.visibility = 'hidden')}
      />
      {perched && !src && <Lids pubkey={pubkey} />}
    </span>
  );
});
