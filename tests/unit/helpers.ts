import { finalizeEvent, generateSecretKey, getPublicKey, type NostrEvent } from 'nostr-tools/pure';
import { NostrClient, type ClientConfig } from '@/nostr/client';
import { MockRelay, type MockRelayOptions } from '../mock-relay/relay';

let n = 0;
export const makeClient = (relays: string[], extra: Partial<ClientConfig> = {}) =>
  new NostrClient({
    relays,
    indexers: relays.slice(0, 1),
    allowLocal: true,
    storage: `test-${process.pid}-${++n}`,
    relayOptions: { baseDelay: 30, maxDelay: 200, eoseMs: 1500, okMs: 800 },
    retryDelay: 60,
    ...extra,
  });
export const relay = (o?: MockRelayOptions) => new MockRelay(o).start();

export interface Person {
  sk: Uint8Array;
  pk: string;
  sign(kind: number, content: string, tags?: string[][], at?: number): NostrEvent;
}
export function someone(): Person {
  const sk = generateSecretKey();
  return {
    sk,
    pk: getPublicKey(sk),
    sign: (kind, content, tags = [], at = Math.floor(Date.now() / 1000)) => {
      const { id, pubkey, created_at, sig } = finalizeEvent({ kind, content, tags, created_at: at }, sk);
      return { id, pubkey, created_at, kind, tags, content, sig };
    },
  };
}
export async function until(check: () => unknown, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  for (;;) {
    if (await check()) return;
    if (Date.now() > end) throw new Error(`timed out waiting for ${check}`);
    await new Promise((r) => setTimeout(r, 15));
  }
}
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
