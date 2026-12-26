import { memo, useState } from 'react';
import { useProfile } from '../nostr/hooks.ts';
import css from './Avatar.module.css';

/** One mascot, a flock of people: anyone without a picture gets a yeti of their own, chosen by their public key. */
const FLOCK = 24;
export const flockImage = (pubkey: string) =>
  `${import.meta.env.BASE_URL}flock/${String((parseInt(pubkey.slice(6, 12), 16) || 0) % FLOCK).padStart(2, '0')}.webp`;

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
  const src = broken === picture ? undefined : picture;
  return (
    <span className={perched ? css['perched'] : css['round']} style={{ width: size, height: size }} data-avatar={src ? 'photo' : 'yeti'}>
      <img
        key={src ?? 'yeti'}
        src={src ?? flockImage(pubkey)}
        alt=""
        loading="lazy"
        decoding="async"
        draggable={false}
        onError={src ? () => setBroken(src) : (e) => (e.currentTarget.style.visibility = 'hidden')}
      />
    </span>
  );
});
