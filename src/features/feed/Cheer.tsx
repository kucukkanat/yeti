import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createStore, useStore } from '@/lib/store';
import type { NostrClient } from '@/nostr';
import { Mascot, move, usePrefs } from '@/ui';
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

/**
 * He is glad for you, and goes. In One at a time he drops into the empty sky above a first, short note;
 * in the list he climbs up behind the message about it. Nothing waits for him.
 */
export function Cheer() {
  const n = useStore(cheering);
  const [seen, setSeen] = useState(n);
  const ref = useRef<HTMLDivElement>(null);
  const on = n !== seen;
  const sky = usePrefs().feedMode === 'deck';
  const away = sky ? -330 : 140;
  useLayoutEffect(() => {
    if (on && ref.current) void move(ref.current).set({ y: away }).to({ y: 0 }, { spring: 'bouncy', delay: 350 });
  }, [on, away]);
  useEffect(() => {
    if (!on) return;
    let live = true;
    const t = setTimeout(() => {
      if (ref.current) void move(ref.current).to({ y: away }, { spring: 'gentle' }).then(() => live && setSeen(n));
    }, STAY);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [on, n, away]);
  if (!on) return null;
  return (
    <div className={css['cheer']} data-sky={sky ? '' : undefined} aria-hidden="true">
      <div ref={ref}>
        <Mascot pose="happy" size={sky ? 210 : 116} />
      </div>
    </div>
  );
}
