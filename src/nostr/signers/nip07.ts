import type { EventTemplate, NostrEvent } from '../types.ts';
import { isHex64 } from '../types.ts';
import type { Signer } from './types.ts';

interface Extension {
  getPublicKey(): Promise<string>;
  signEvent(e: EventTemplate): Promise<NostrEvent>;
  nip04?: { decrypt(peer: string, payload: string): Promise<string> };
  nip44?: { encrypt(peer: string, text: string): Promise<string>; decrypt(peer: string, payload: string): Promise<string> };
}
const extension = () => (globalThis as { nostr?: Extension }).nostr;

export const hasExtension = () => !!extension();

/** Pass the stored pubkey when restoring a session; omit it when signing in. */
export async function openSigner(expected?: string): Promise<Signer> {
  const ext = extension();
  if (!ext) throw new Error('No signing extension found in this browser. Install one, then try again.');
  const pubkey = expected ?? (await ext.getPublicKey());
  if (!isHex64(pubkey)) throw new Error('The extension did not return an account.');
  const cipher = () => {
    if (!ext.nip44) throw new Error('Your signing extension does not support private messages.');
    return ext.nip44;
  };
  return {
    kind: 'nip07',
    pubkey,
    async signEvent(t) {
      const e = await ext.signEvent(t);
      if (e.pubkey !== pubkey) throw new Error('The extension is using a different account. Switch it back and try again.');
      return e;
    },
    decrypt04: async (peer, payload) => (await ext.nip04?.decrypt(peer, payload).catch(() => null)) ?? null,
    encrypt44: async (peer, text) => cipher().encrypt(peer, text),
    async decrypt44(items) {
      const c = cipher();
      const out: (string | null)[] = [];
      for (const i of items) out.push(await c.decrypt(i.peer, i.payload).catch(() => null));
      return out;
    },
  };
}
