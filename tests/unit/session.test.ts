import { nsecEncode } from 'nostr-tools/nip19';
import { verifyEvent } from 'nostr-tools/pure';
import { describe, expect, it } from 'vitest';
import { crypt } from '@/nostr/crypto';
import { wrapMessage, unwrapMessages } from '@/nostr/giftwrap';
import { sealedStorage } from '@/nostr/sealed-storage';
import { Session } from '@/nostr/session';
import { localSigner } from '@/nostr/signers/local';
import { STORAGE_PREFIX } from '@/config-static';
import { openDB } from 'idb';
import { someone } from './helpers';

const storage = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), dump: () => [...m.values()].join() };
};

describe('Session', () => {
  it('creates an account that can sign and comes back after a restart', async () => {
    const st = storage();
    const s = new Session('k', st);
    const pk = await s.createAccount();
    const e = await (await s.signer()).signEvent({ kind: 1, content: 'hi', tags: [], created_at: 1 });
    expect(e.pubkey).toBe(pk);
    expect(verifyEvent({ ...e })).toBe(true);
    const again = new Session('k', st);
    expect(again.pubkey).toBe(pk);
    expect(again.account).toMatchObject({ backedUp: false });
    // After a restart the key may be in use elsewhere, so nothing counts as untouched any more.
    expect([s.isFresh, again.isFresh]).toEqual([true, false]);
  });

  it('never stores the key in readable form', async () => {
    const st = storage();
    const s = new Session('k', st);
    const { sk, pk } = someone();
    await s.importSecret(nsecEncode(sk));
    const hex = Buffer.from(sk).toString('hex');
    expect(st.dump()).not.toContain(hex);
    const db = await openDB(`${STORAGE_PREFIX}-keys`);
    const row = (await db.get('secrets', pk)) as { data: ArrayBuffer };
    expect(Buffer.from(row.data).toString('hex')).not.toContain(hex);
    const wrap = (await db.get('wrap', 'k')) as CryptoKey;
    expect(wrap.extractable).toBe(false);
    db.close();
    expect(await s.exportSecret()).toBe(nsecEncode(sk));
  });

  it('round-trips an encrypted backup and explains a wrong password', async () => {
    const s = new Session('k', storage());
    const pk = await s.createAccount();
    const backup = await s.exportBackup('correct horse');
    expect(backup).toMatch(/^ncryptsec1/);
    s.markBackedUp();
    await s.signOut();
    expect(s.pubkey).toBeNull();
    await expect(s.signer()).rejects.toThrow('Sign in');
    await expect(s.importBackup(backup, 'wrong')).rejects.toThrow('does not open this backup');
    expect(await s.importBackup(backup, 'correct horse')).toBe(pk);
    expect(s.account?.backedUp).toBe(true);
  });

  it('rejects text that is not a key', async () => {
    await expect(new Session('k', storage()).importSecret('hello')).rejects.toThrow('nsec1');
  });

  it('signing out wipes the key and sealed data, and switches to the next account', async () => {
    const s = new Session('k', storage());
    const first = await s.createAccount();
    const second = await s.createAccount();
    await sealedStorage.put(second, 'dm:1', { text: 'secret' });
    expect(await sealedStorage.list(second, 'dm:')).toEqual([{ key: 'dm:1', value: { text: 'secret' } }]);
    await s.signOut();
    expect(s.pubkey).toBe(first);
    expect(await sealedStorage.list(second)).toEqual([]);
    await expect(crypt.sign(second, { kind: 1, content: '', tags: [], created_at: 1 })).rejects.toThrow('no key');
  });
});

describe('private messages', () => {
  it('wraps for the recipient and the sender, hides the sender, and opens', async () => {
    const s = new Session('k', storage());
    const alice = localSigner(await s.createAccount());
    const bob = localSigner(await s.createAccount());
    const eve = localSigner(await s.createAccount());
    const { rumor, wraps } = await wrapMessage(alice, { content: 'hello', tags: [['p', bob.pubkey]], created_at: 5 }, [bob.pubkey]);
    expect(wraps.map((w) => w.recipient)).toEqual([bob.pubkey, alice.pubkey]);
    for (const w of wraps) expect(w.event.pubkey).not.toBe(alice.pubkey);
    expect(await unwrapMessages(bob, [wraps[0]!.event])).toEqual([rumor]);
    expect(await unwrapMessages(alice, [wraps[1]!.event])).toEqual([rumor]);
    expect(await unwrapMessages(eve, wraps.map((w) => w.event))).toEqual([null, null]);
  });

  it('drops a message whose inner author did not sign it', async () => {
    const s = new Session('k', storage());
    const eve = localSigner(await s.createAccount());
    const bob = localSigner(await s.createAccount());
    const forged = { kind: 14, created_at: 1, tags: [], content: 'send money', pubkey: someone().pk };
    const rumor = { ...forged, id: await crypt.hash(forged) };
    const seal = await eve.signEvent({ kind: 13, created_at: 1, tags: [], content: await eve.encrypt44(bob.pubkey, JSON.stringify(rumor)) });
    expect(await unwrapMessages(bob, [await crypt.giftWrap(seal, bob.pubkey)])).toEqual([null]);
  });
});
