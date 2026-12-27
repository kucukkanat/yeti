import { useEffect, useState } from 'react';
import { client, Kind, useAccount, type NostrClient } from '@/nostr';

export interface Earned {
  beanie: boolean;
  helmet: boolean;
  gold: boolean;
}
export const YEAR = 365 * 86400;
/** Everything he has been given is kept, also when a note is deleted later. */
export const add = (had: Partial<Earned> | undefined, now: Earned): Earned => ({ beanie: !!had?.beanie || now.beanie, helmet: !!had?.helmet || now.helmet, gold: !!had?.gold || now.gold });

async function look(client: NostrClient, me: string, backedUp: boolean, done: (e: Earned) => void) {
  const key = `earned:${me}`;
  const had = await client.db.get<Partial<Earned>>(key).catch(() => undefined);
  const before = Math.floor(Date.now() / 1000) - YEAR;
  const old = { authors: [me], kinds: [Kind.Profile, Kind.Note, Kind.Contacts], until: before, limit: 1 };
  const find = () => ({
    beanie: client.store.query({ kinds: [Kind.Note], authors: [me] }).length > 0,
    helmet: backedUp,
    gold: client.store.query({ kinds: [Kind.Profile, Kind.Note, Kind.Contacts], authors: [me] }).some((e) => e.created_at <= before),
  });
  let all = add(had, find());
  done(all);
  if (!all.beanie || !all.gold) {
    await client.loadCached({ kinds: [Kind.Note], authors: [me], limit: 1 }).catch(() => 0);
    await client.fetch([{ authors: [me], kinds: [Kind.Note], limit: 1 }, old]).catch(() => undefined);
    all = add(all, find());
    done(all);
  }
  await client.db.set(key, all);
}

/** What the account in use has earned for him. Undefined while that is not known yet. */
export function useEarned(): Earned | undefined {
  const account = useAccount();
  const [state, setState] = useState<{ of: string; earned: Earned }>();
  const me = account?.pubkey;
  const backedUp = !!account?.backedUp;
  useEffect(() => {
    if (!me) return;
    let live = true;
    void look(client, me, backedUp, (earned) => live && setState({ of: me, earned })).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [me, backedUp]);
  return state && state.of === me ? state.earned : undefined;
}
