import { finalizeEvent, generateSecretKey, getEventHash, getPublicKey, verifyEvent } from 'nostr-tools/pure';
import * as nip04 from 'nostr-tools/nip04';
import * as nip19 from 'nostr-tools/nip19';
import * as nip44 from 'nostr-tools/nip44';
import * as nip49 from 'nostr-tools/nip49';
import type { EventTemplate, NostrEvent, Rumor, UnsignedEvent } from '../types.ts';
import { isEventShape } from '../types.ts';
import * as keystore from './keystore.ts';

/** Everything that touches curves or private keys. Runs in the worker in browsers, inline in tests. */

const secrets = new Map<string, Uint8Array>();
async function secret(pubkey: string): Promise<Uint8Array> {
  const cached = secrets.get(pubkey);
  if (cached) return cached;
  const sk = await keystore.getSecret(pubkey);
  if (!sk) throw new Error('This account has no key on this device. Sign in again.');
  secrets.set(pubkey, sk);
  return sk;
}
async function store(sk: Uint8Array): Promise<string> {
  const pubkey = getPublicKey(sk);
  await keystore.putSecret(pubkey, sk);
  secrets.set(pubkey, sk);
  return pubkey;
}

const conversationKeys = new Map<string, Uint8Array>();
async function conversation(pubkey: string, peer: string): Promise<Uint8Array> {
  const id = pubkey + peer;
  let k = conversationKeys.get(id);
  if (!k) {
    k = nip44.getConversationKey(await secret(pubkey), peer);
    if (conversationKeys.size > 500) conversationKeys.clear();
    conversationKeys.set(id, k);
  }
  return k;
}

const verifyOne = (e: NostrEvent) => {
  try {
    // Copy so a cached "verified" marker on the object can never be trusted.
    const { id, pubkey, created_at, kind, tags, content, sig } = e;
    return verifyEvent({ id, pubkey, created_at, kind, tags, content, sig });
  } catch {
    return false;
  }
};

const decodeSecret = (text: string): Uint8Array => {
  const t = text.trim().replace(/^nostr:/, '');
  if (/^[0-9a-f]{64}$/i.test(t)) return Uint8Array.from(t.match(/../g)!, (h) => parseInt(h, 16));
  const d = nip19.decode(t);
  if (d.type !== 'nsec') throw new Error('not a secret key');
  return d.data;
};

/** Large, and only needed on the rare day someone writes their key down or types it in. */
const wordTools = () => Promise.all([import('@scure/bip39'), import('@scure/bip39/wordlists/english.js')]);
/**
 * Whose key some words are. 24 of them hold the key itself, which works for every account there is. Other apps make keys
 * out of words the way wallets do (NIP-06), so 24 words can mean two accounts, and fewer only that.
 */
async function keysOfWords(words: string): Promise<Uint8Array[]> {
  const [{ mnemonicToEntropy }, { wordlist }] = await wordTools();
  const entropy = mnemonicToEntropy(words, wordlist);
  const { privateKeyFromSeedWords } = await import('nostr-tools/nip06');
  const keys = [privateKeyFromSeedWords(words)];
  if (entropy.length === 32) keys.unshift(entropy);
  return keys.filter((k) => {
    try {
      return !!getPublicKey(k);
    } catch {
      return false;
    }
  });
}

/** NIP-59 timestamps are blurred by up to two days. */
const blurred = () => Math.floor(Date.now() / 1000 - Math.random() * 172800);

export const ops = {
  verify: async (events: NostrEvent[]): Promise<boolean[]> => events.map(verifyOne),

  createKey: async () => store(generateSecretKey()),
  /** Accepts nsec or 64 hex characters. */
  importSecret: async (text: string) => store(decodeSecret(text)),
  importEncrypted: async (ncryptsec: string, password: string) =>
    store(nip49.decrypt(ncryptsec.trim(), password.normalize('NFKC'))),
  exportSecret: async (pubkey: string) => nip19.nsecEncode(await secret(pubkey)),
  exportEncrypted: async (pubkey: string, password: string): Promise<string> =>
    nip49.encrypt(await secret(pubkey), password.normalize('NFKC'), 16, 0x02),
  exportWords: async (pubkey: string): Promise<string> => {
    const [{ entropyToMnemonic }, { wordlist }] = await wordTools();
    return entropyToMnemonic(await secret(pubkey), wordlist);
  },
  readWords: async (words: string): Promise<string[]> => (await keysOfWords(words)).map((k) => getPublicKey(k)),
  importWords: async (words: string, pubkey: string): Promise<string> => {
    const key = (await keysOfWords(words)).find((k) => getPublicKey(k) === pubkey);
    if (!key) throw new Error('These words are for another account.');
    return store(key);
  },
  forgetKey: async (pubkey: string) => {
    secrets.delete(pubkey);
    conversationKeys.clear();
    await keystore.deleteSecret(pubkey);
  },
  listKeys: () => keystore.listSecrets(),

  sign: async (pubkey: string, t: EventTemplate): Promise<NostrEvent> => {
    const { id, sig, kind, created_at, tags, content } = finalizeEvent(
      { kind: t.kind, created_at: t.created_at, tags: t.tags, content: t.content },
      await secret(pubkey),
    );
    return { id, pubkey, created_at, kind, tags, content, sig };
  },
  /** Signed by a key that exists only for this one event. */
  signOnce: async (t: EventTemplate): Promise<NostrEvent> => {
    const e = finalizeEvent({ kind: t.kind, created_at: t.created_at, tags: t.tags, content: t.content }, generateSecretKey());
    return { id: e.id, pubkey: e.pubkey, created_at: e.created_at, kind: e.kind, tags: e.tags, content: e.content, sig: e.sig };
  },
  encrypt44: async (pubkey: string, peer: string, text: string) => nip44.encrypt(text, await conversation(pubkey, peer)),
  /** Failures come back as null so one bad message does not sink the batch. */
  decrypt44: async (pubkey: string, items: { peer: string; payload: string }[]): Promise<(string | null)[]> => {
    const out: (string | null)[] = [];
    for (const { peer, payload } of items) {
      try {
        if (payload.length > 200_000) throw new Error('too large');
        out.push(nip44.decrypt(payload, await conversation(pubkey, peer)));
      } catch {
        out.push(null);
      }
    }
    return out;
  },

  /** Only for reading old lists. Nothing is written this way any more. */
  decrypt04: async (pubkey: string, peer: string, payload: string): Promise<string | null> => {
    try {
      return payload.length > 200_000 ? null : nip04.decrypt(await secret(pubkey), peer, payload);
    } catch {
      return null;
    }
  },

  hash: async (e: UnsignedEvent): Promise<string> => getEventHash(e),
  /** Outer layer of a private message: signed by a throwaway key, readable only by the recipient. */
  giftWrap: async (seal: NostrEvent, recipient: string): Promise<NostrEvent> => {
    const sk = generateSecretKey();
    const content = nip44.encrypt(JSON.stringify(seal), nip44.getConversationKey(sk, recipient));
    const e = finalizeEvent({ kind: 1059, created_at: blurred(), tags: [['p', recipient]], content }, sk);
    return { id: e.id, pubkey: e.pubkey, created_at: e.created_at, kind: e.kind, tags: e.tags, content: e.content, sig: e.sig };
  },
  /** Checks a decrypted seal and rumor: signature valid, and the inner author is who signed the seal. */
  checkSeal: async (seal: unknown): Promise<boolean> => isEventShape(seal) && seal.kind === 13 && verifyOne(seal),
  checkRumor: async (r: Rumor, sealAuthor: string): Promise<boolean> => {
    try {
      return r.pubkey === sealAuthor && getEventHash(r) === r.id;
    } catch {
      return false;
    }
  },

  /** Throwaway keypairs for remote signer sessions; the secret stays in the keystore under `id`. */
  /** Makes one and returns its public key. Sign and encrypt with the same `id`; forgetKey(id) removes it. */
  createSessionKey: async (id: string): Promise<string> => {
    const sk = generateSecretKey();
    await keystore.putSecret(id, sk);
    secrets.set(id, sk);
    return getPublicKey(sk);
  },
  putSecretBytes: (id: string, bytes: Uint8Array) => keystore.putSecret(id, bytes),
  getSecretBytes: (id: string) => keystore.getSecret(id),
  deleteSecretBytes: (id: string) => keystore.deleteSecret(id),

  sealPut: (id: string, text: string) => keystore.putSealed(id, text),
  sealGet: (prefix: string) => keystore.getSealed(prefix),
  sealDelete: (prefix: string) => keystore.deleteSealed(prefix),
};
export type Ops = typeof ops;
