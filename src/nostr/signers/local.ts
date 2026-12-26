import { crypt } from '../crypto/index.ts';
import type { Signer } from './types.ts';

/** The key lives in the crypto worker and its keystore; this only passes requests along. */
export const localSigner = (pubkey: string): Signer => ({
  kind: 'local',
  pubkey,
  signEvent: (t) => crypt.sign(pubkey, t),
  encrypt44: (peer, text) => crypt.encrypt44(pubkey, peer, text),
  decrypt44: (items) => crypt.decrypt44(pubkey, items),
  decrypt04: (peer, payload) => crypt.decrypt04(pubkey, peer, payload),
});
