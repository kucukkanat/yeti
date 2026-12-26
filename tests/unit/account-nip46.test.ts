import { decrypt, encrypt, getConversationKey } from 'nostr-tools/nip44';
import { generateSecretKey, verifyEvent } from 'nostr-tools/pure';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { crypt } from '@/nostr/crypto';
import { Session } from '@/nostr/session';
import { connectBunker, invite, openSigner, parseBunker, type RemoteOptions } from '@/nostr/signers/nip46';
import type { MockRelay } from '../mock-relay/relay';
import { MockSigner } from '../mock-relay/signer';
import { relay, someone, until, type Person } from './helpers';

const opts: RemoteOptions = { allowLocal: true, timeout: 700, relayOptions: { baseDelay: 30, maxDelay: 100, okMs: 600 } };
const note = { kind: 1, created_at: 1700000000, content: 'hello', tags: [['t', 'x']] };
let r: MockRelay;
let owner: Person;
let remote: MockSigner;
beforeEach(async () => {
  r = await relay();
  owner = someone();
  remote = new MockSigner(r, owner.sk, generateSecretKey());
});
afterEach(async () => {
  remote.stop();
  await r.stop();
});

describe('remote signer', () => {
  it('reads links', () => {
    const pk = someone().pk;
    expect(parseBunker(`bunker://${pk}?relay=wss%3A%2F%2Fa.example&relay=wss://b.example/&secret=s`)).toEqual({ remote: pk, relays: ['wss://a.example', 'wss://b.example'], secret: 's' });
    expect(parseBunker(`bunker://${pk}?relay=ws://a.example`)).toBeNull();
    expect(parseBunker(`bunker://${pk}`)).toBeNull();
    expect(parseBunker('nsec1abc')).toBeNull();
  });

  it('connects with a link, signs, and keeps the account apart from the signer key', async () => {
    const { signer, data } = await connectBunker(remote.link, opts);
    expect(signer.pubkey).toBe(owner.pk);
    expect(data.remote).toBe(remote.pubkey);
    const e = await signer.signEvent(note);
    expect(verifyEvent({ ...e })).toBe(true);
    expect(e).toMatchObject({ ...note, pubkey: owner.pk });
    signer.close?.();
  });

  it('never puts the session key in what is saved, and works again after a restart', async () => {
    const { signer, data } = await connectBunker(remote.link, opts);
    const secret = Buffer.from((await crypt.getSecretBytes(data.key))!).toString('hex');
    expect(JSON.stringify(data)).not.toContain(secret);
    signer.close?.();
    const again = await openSigner(owner.pk, data, opts);
    expect((await again.signEvent(note)).pubkey).toBe(owner.pk);
    again.close?.();
  });

  it('encrypts and decrypts; one bad message does not sink the batch', async () => {
    const { signer } = await connectBunker(remote.link, opts);
    const peer = someone();
    const k = getConversationKey(peer.sk, owner.pk);
    expect(decrypt(await signer.encrypt44(peer.pk, 'hi'), k)).toBe('hi');
    expect(await signer.decrypt44([{ peer: peer.pk, payload: encrypt('one', k) }, { peer: peer.pk, payload: 'junk' }, { peer: peer.pk, payload: encrypt('two', k) }])).toEqual(['one', null, 'two']);
    remote.silent = true;
    await expect(signer.decrypt44([{ peer: peer.pk, payload: encrypt('one', k) }])).rejects.toThrow('did not answer');
    signer.close?.();
  });

  it('explains refusal, silence and a wrong link', async () => {
    const { signer } = await connectBunker(remote.link, opts);
    remote.refuse.add('sign_event');
    await expect(signer.signEvent(note)).rejects.toThrow('said no');
    remote.silent = true;
    await expect(signer.signEvent(note)).rejects.toThrow('did not answer');
    remote.silent = false;
    await expect(connectBunker(remote.link.replace('open-sesame', 'nope'), opts)).rejects.toThrow('did not accept');
    await expect(connectBunker('bunker://nope', opts)).rejects.toThrow('not complete');
    const down = remote.link;
    await r.stop();
    await expect(connectBunker(down, opts)).rejects.toThrow('cannot be reached');
    signer.close?.();
    await expect(signer.signEvent(note)).rejects.toThrow('signed out');
    await r.start();
  });

  it('rejects an event that is not what was asked for', async () => {
    const { signer } = await connectBunker(remote.link, opts);
    const run = remote['run'].bind(remote);
    remote['run'] = (m, p) => (m === 'sign_event' ? run(m, [JSON.stringify({ ...note, content: 'buy my coin' })]) : run(m, p));
    await expect(signer.signEvent(note)).rejects.toThrow('unexpected');
    signer.close?.();
  });

  it('passes on a page to visit and keeps waiting', async () => {
    remote.authUrl = { url: 'https://signer.example/approve', delay: 900 };
    const urls: string[] = [];
    const { signer } = await connectBunker(remote.link, { ...opts, onauth: (u) => urls.push(u) });
    expect(urls).toEqual(['https://signer.example/approve']);
    signer.close?.();
  });

  it('ignores a page that is not a web address', async () => {
    remote.authUrl = { url: 'javascript:alert(1)', delay: 100 };
    const urls: string[] = [];
    const { signer } = await connectBunker(remote.link, { ...opts, onauth: (u) => urls.push(u) });
    expect(urls).toEqual([]);
    signer.close?.();
  });

  it('accepts a signer that comes to us, and only with the right secret', async () => {
    const i = await invite([r.url], opts);
    expect(i.uri).toMatch(/^nostrconnect:\/\/[0-9a-f]{64}\?relay=/);
    const client = new URL(i.uri.replace('nostrconnect:', 'https:')).hostname;
    const stranger = new MockSigner(r, someone().sk, generateSecretKey());
    stranger.say(client, { id: 'x', result: 'guess' });
    remote.scan(i.uri);
    const { signer, data } = await i.connected;
    expect(signer.pubkey).toBe(owner.pk);
    expect(data.remote).toBe(remote.pubkey);
    stranger.stop();
    signer.close?.();
  });

  it('cancelling an invitation forgets its key', async () => {
    const before = (await crypt.listKeys()).length;
    const i = await invite([r.url], opts);
    expect((await crypt.listKeys()).length).toBe(before + 1);
    i.cancel();
    await expect(i.connected).rejects.toThrow();
    await until(async () => (await crypt.listKeys()).length === before);
  });

  it('signing out forgets the session key', async () => {
    const m = new Map<string, string>();
    const s = new Session('remote', { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) });
    const { signer, data } = await connectBunker(remote.link, opts);
    s.addExternal(signer, data);
    expect(s.account).toMatchObject({ kind: 'nip46', backedUp: true });
    await s.signOut();
    expect(await crypt.getSecretBytes(data.key)).toBeUndefined();
  });
});
