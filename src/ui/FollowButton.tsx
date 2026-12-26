import { useRef, type MouseEvent } from 'react';
import { useIsFollowing, useMe, useProfile } from '../nostr/hooks.ts';
import { client } from '../nostr/instance.ts';
import { authorColor } from './colors.ts';
import { Button } from './controls.tsx';
import { Icon } from './Icon.tsx';
import { burst, haptic, hop, move } from './motion/index.ts';
import { toastError } from './Toast.tsx';

/**
 * Follow and unfollow. Turns into a check, and the person's avatar in the same `[data-person]` element hops.
 * Draws nothing for yourself.
 */
export function FollowButton({ pubkey }: { pubkey: string }) {
  const on = useIsFollowing(pubkey);
  const me = useMe();
  const { name } = useProfile(pubkey);
  const label = useRef<HTMLSpanElement>(null);
  if (pubkey === me) return null;
  const toggle = (e: MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const button = e.currentTarget;
    haptic(on ? 'tick' : 'success');
    if (label.current) void move(label.current).set({ scale: 0.55 }).to({ scale: 1 }, { spring: 'bouncy' });
    if (!on) {
      const r = button.getBoundingClientRect();
      const c = authorColor(pubkey);
      burst(r.left + r.width / 2, r.top + r.height / 2, [c.body, c.light], 10);
      const face = button.closest('[data-person]')?.querySelector<HTMLElement>('[data-face]');
      if (face) void hop(face);
    }
    client.actions[on ? 'unfollow' : 'follow']([pubkey]).catch(toastError);
  };
  return (
    <Button look={on ? 'soft' : 'primary'} aria-pressed={on} aria-label={on ? `Following ${name}` : `Follow ${name}`} onClick={toggle}>
      <span ref={label} style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
        {on && <Icon name="check" size={18} stroke={2.6} />}
        {on ? 'Following' : 'Follow'}
      </span>
    </Button>
  );
}
