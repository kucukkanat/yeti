import * as nip04 from 'nostr-tools/nip04';
import * as nip44 from 'nostr-tools/nip44';
import { afterEach, describe, expect, it } from 'vitest';
import type { NostrClient } from '@/nostr/client';
import { muteRules, mutedContent } from '@/nostr/mutes';
import { sealedStorage } from '@/nostr/sealed-storage';
import type { Signer } from '@/nostr/signers/types';
import { makeClient, relay, sleep, someone, until, type Person } from './helpers';
import type { MockRelay } from '../mock-relay/relay';

let c: NostrClient | undefined;
let r: MockRelay | undefined;
afterEach(async () => {
  await c?.destroy();
  await r?.stop();
});
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const seal = (me: Person, tags: string[][]) => nip44.encrypt(JSON.stringify(tags), nip44.getConversationKey(me.sk, me.pk));

describe('what a mute list hides', () => {
  const says = (content: string, words: string[], tags: string[][] = []) => mutedContent(someone().sign(1, content, tags), muteRules(words.map((w) => ['word', w])));
  it('finds words, not parts of words', () => {
    expect(says('Best CASINO in town', ['casino'])).toBe(true);
    expect(says('many casinos', ['casino'])).toBe(true);
    expect(says('#casino', ['casino'])).toBe(true);
    expect(says('start', ['art'])).toBe(false);
    expect(says('article', ['art'])).toBe(false);
    expect(says('my art', ['art'])).toBe(true);
    expect(says('a (b) c++ d', ['c++'])).toBe(true);
    expect(says('良い天気です', ['天気'])).toBe(true);
    expect(says('two  words here', ['no such'])).toBe(false);
    expect(says('built-in things', ['built-in'])).toBe(true);
    expect(says('anything', ['', ' '])).toBe(false);
  });
  it('knows topics and conversations', () => {
    const id = 'ab'.repeat(32);
    const rules = muteRules([['t', 'Spam'], ['e', id]]);
    expect(mutedContent(someone().sign(1, 'x', [['t', 'spam']]), rules)).toBe(true);
    expect(mutedContent(someone().sign(1, 'x', [['e', id, '', 'root']]), rules)).toBe(true);
    expect(mutedContent(someone().sign(1, 'x', [['e', id, '', 'mention']]), rules)).toBe(false);
  });
});

describe('the private part of a mute list', () => {
  it('is honoured, kept as it is, and only undone where it was made', async () => {
    r = await relay();
    c = makeClient([r.url]);
    const [me, foe, open] = [someone(), someone(), someone()];
    const content = seal(me, [['p', foe.pk], ['word', 'casino']]);
    r.add(me.sign(10002, '', [['r', r.url]]));
    r.add(me.sign(10000, content, [['p', open.pk], ['x', 'keep']], 1000));
    await c.start();
    await c.session.importSecret(hex(me.sk));
    await until(() => c!.actions.isMuted(foe.pk));
    expect(c.actions.isMuted(open.pk)).toBe(true);
    expect(c.actions.isHidden(someone().sign(1, 'casino'))).toBe(true);
    expect(c.actions.isHidden(me.sign(1, 'my casino'))).toBe(false);
    const other = someone().pk;
    await c.actions.setMuted(other, true);
    const now = c.store.replaceable(10000, me.pk)!;
    expect(now.content).toBe(content);
    expect(now.tags).toEqual([['p', open.pk], ['x', 'keep'], ['p', other]]);
    await expect(c.actions.setMuted(foe.pk, false)).rejects.toThrow('privately');
    expect(c.actions.isMuted(foe.pk)).toBe(true);
    // Not readable next to the feed.
    expect(JSON.stringify(await c.db.load({ kinds: [10000] }))).not.toContain(foe.pk);
    await c.session.signOut();
    await until(async () => !(await sealedStorage.list(me.pk)).length);
    expect(c.actions.isMuted(foe.pk)).toBe(false);
  });
  it('reads lists written the older way', async () => {
    r = await relay();
    c = makeClient([r.url]);
    const [me, foe] = [someone(), someone()];
    r.add(me.sign(10002, '', [['r', r.url]]));
    r.add(me.sign(10000, nip04.encrypt(me.sk, me.pk, JSON.stringify([['p', foe.pk]])), []));
    await c.start();
    await c.session.importSecret(hex(me.sk));
    await until(() => c!.actions.isMuted(foe.pk));
  });
  it('asks a signer once per version, also after a no', async () => {
    r = await relay();
    c = makeClient([r.url]);
    const me = someone();
    const foe = someone().pk;
    let asked = 0;
    let answer: string | null = null;
    const signer: Signer = {
      kind: 'nip07', pubkey: me.pk,
      signEvent: async (t) => me.sign(t.kind, t.content, t.tags, t.created_at),
      encrypt44: async () => '',
      decrypt44: async (items) => (asked++, items.map(() => answer)),
    };
    r.add(me.sign(10002, '', [['r', r.url]]));
    r.add(me.sign(10000, 'first secret', [], 1000));
    await c.start();
    c.session.addExternal(signer);
    await until(() => asked === 1);
    await sleep(50);
    // Same encrypted part, new version: nothing to ask.
    await c.actions.setMuted(someone().pk, true);
    c.session.markBackedUp();
    await sleep(100);
    expect(asked).toBe(1);
    const again = makeClient([r.url], { storage: c.config.storage });
    await again.start();
    again.session.addExternal(signer);
    await sleep(400);
    expect(asked).toBe(1);
    await again.destroy();
    answer = JSON.stringify([['p', foe]]);
    r.add(me.sign(10000, 'second secret', [], Math.floor(Date.now() / 1000) + 5));
    await until(() => c!.actions.isMuted(foe));
    expect(asked).toBe(2);
  });
});
