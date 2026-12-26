import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createStore, useStore } from '@/lib/store';
import type { NostrClient } from '@/nostr';
import { Mascot, move } from '@/ui';
import css from './home.module.css';

const cheering = createStore(0);

/** True once per account that was made on this device: for the note after which nothing is empty any more. */
export async function firstNote(client: NostrClient, me: string): Promise<boolean> {
  const account = client.session.account;
  if (!account?.fresh || account.pubkey !== me) return false;
  const key = `first-note:${me}`;
  if (await client.db.get<boolean>(key)) return false;
  await client.db.set(key, true);
  return client.store.query({ kinds: [1], authors: [me] }).length <= 1;
}
export const cheer = () => cheering.set((n) => n + 1);

const STAY = 2700;

/** He climbs up behind the message about it, is glad for you, and goes. Nothing waits for him and nothing is covered for long. */
export function Cheer() {
  const n = useStore(cheering);
  const [seen, setSeen] = useState(n);
  const ref = useRef<HTMLDivElement>(null);
  const on = n !== seen;
  useLayoutEffect(() => {
    if (on && ref.current) void move(ref.current).set({ y: 140 }).to({ y: 0 }, { spring: 'bouncy', delay: 350 });
  }, [on]);
  useEffect(() => {
    if (!on) return;
    let live = true;
    const t = setTimeout(() => {
      if (ref.current) void move(ref.current).to({ y: 140 }, { spring: 'gentle' }).then(() => live && setSeen(n));
    }, STAY);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [on, n]);
  if (!on) return null;
  return (
    <div className={css['cheer']} aria-hidden="true">
      <div ref={ref}>
        <Mascot pose="happy" size={116} />
      </div>
    </div>
  );
}
