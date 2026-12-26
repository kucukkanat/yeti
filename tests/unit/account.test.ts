import { wordlist } from '@scure/bip39/wordlists/english.js';
import { npubEncode, nsecEncode } from 'nostr-tools/nip19';
import { encrypt } from 'nostr-tools/nip49';
import { describe, expect, it } from 'vitest';
import { backupFile, backupFileName, findBackup, passwordProblem } from '@/features/account/backup';
import { applyChanges, parseConnections } from '@/features/account/connections';
import { classify } from '@/features/account/credentials';
import { squareOf } from '@/features/account/photo';
import { DOES, LOOKS, suggestPhrase, tidyPhrase, WHAT, WHO } from '@/features/account/phrase';
import { platformOf } from '@/features/account/platform';
import { isAddress, nameFields, rawProfile, webAddress } from '@/features/account/profile-fields';
import { qr } from '@/features/account/qr';
import { shouldRemind } from '@/features/account/service';
import { completions, quiz, splitWords, wordProblem } from '@/features/account/words';
import { normalizeRelayUrl } from '@/nostr/relay-url';
import { mediaServers } from '@/nostr/blossom';
import { makeClient, relay, someone, until } from './helpers';

const DAY = 86400_000;

describe('signing in', () => {
  const p = someone();
  const encrypted = encrypt(p.sk, 'pw', 4);
  it('recognises what was pasted', () => {
    expect(classify('  ').type).toBe('empty');
    expect(classify(` ${nsecEncode(p.sk)}\n`).type).toBe('key');
    expect(classify(p.pk).type).toBe('key');
    expect(classify(npubEncode(p.pk)).type).toBe('public');
    expect(classify('bunker://abc?relay=x').type).toBe('bunker');
    expect(classify('nostrconnect://abc').type).toBe('invite');
    expect(classify('my password').type).toBe('unknown');
    expect(classify(encrypted)).toEqual({ type: 'backup', encrypted });
  });
  it('finds the key in a whole backup file', () => {
    expect(classify(backupFile('Sam', encrypted))).toEqual({ type: 'backup', encrypted });
    expect(findBackup('nothing here')).toBeNull();
  });
  it('takes a backup as a link, and typed in groups', () => {
    expect(findBackup(`https://a.example/yeti/sign-in#${encrypted}`)).toBe(encrypted);
    const groups = encrypted.match(/.{1,4}/g)!;
    expect(classify(`${groups.join(' ').toUpperCase()}\nand some notes`)).toEqual({ type: 'backup', encrypted });
    expect(findBackup(groups.slice(0, -1).join(' '))).toBeNull();
  });
  it('tells a slip of the pen from a wrong password', async () => {
    const client = makeClient([]);
    const slip = encrypted.slice(0, 50) + (encrypted[50] === 'q' ? 'p' : 'q') + encrypted.slice(51);
    await expect(client.session.importBackup(slip, 'pw')).rejects.toThrow('letter');
    await expect(client.session.importBackup(encrypted, 'wrong')).rejects.toThrow('password');
    expect(await client.session.importBackup(encrypted, 'pw')).toBe(p.pk);
  });
});

describe('words', () => {
  it('are the key itself, for any account', async () => {
    const client = makeClient([]);
    for (let i = 0; i < 5; i++) {
      const p = someone();
      await client.session.importSecret(nsecEncode(p.sk));
      const words = await client.session.exportWords();
      expect(words.split(' ')).toHaveLength(24);
      expect(wordProblem(words.split(' '), wordlist)).toBeNull();
      await client.session.signOut();
      const people = await client.session.readWords(words);
      expect(people).toHaveLength(2);
      expect(people[0]).toBe(p.pk);
      expect(await client.session.importWords(words, p.pk)).toBe(p.pk);
      expect(await client.session.exportSecret()).toBe(nsecEncode(p.sk));
    }
  });
  it('from other apps work too, the way NIP-06 says', async () => {
    const client = makeClient([]);
    const words = 'leader monkey parrot ring guide accident before fence cannon height naive bean';
    const people = await client.session.readWords(words);
    expect(people).toEqual(['17162c921dc4d2518f9a101db33695df1afb56ab82f5ff3e5da6eec3ca5cd917']);
    await client.session.importWords(words, people[0]!);
    expect(await client.session.exportSecret()).toBe('nsec10allq0gjx7fddtzef0ax00mdps9t2kmtrldkyjfs8l5xruwvh2dq0lhhkp');
    const long = 'what bleak badge arrange retreat wolf trade produce cricket blur garlic valid proud rude strong choose busy staff weather area salt hollow arm fade';
    expect((await client.session.readWords(long))[1]).toBe('d41b22899549e1f3d335a31002cfd382174006e166d3e658e3a5eecdb6463573');
  });
  it('that are wrong or swapped are refused', async () => {
    const client = makeClient([]);
    const p = someone();
    await client.session.importSecret(nsecEncode(p.sk));
    const words = (await client.session.exportWords()).split(' ');
    const swapped = [words[1]!, words[0]!, ...words.slice(2)].join(' ');
    const read = await client.session.readWords(swapped).catch((e: Error) => e.message);
    // One swap in 256 goes unnoticed; it must then lead to someone else.
    if (typeof read === 'string') expect(read).toContain('belong together');
    else if (words[0] !== words[1]) expect(read).not.toContain(p.pk);
    await expect(client.session.importWords(words.join(' '), someone().pk)).rejects.toThrow('another account');
  });
  it('can be typed as they are on paper', () => {
    expect(splitWords('1. Leader, 2. monkey\n3) PARROT')).toEqual(['leader', 'monkey', 'parrot']);
    expect(classify('1. leader 2. monkey 3. parrot').type).toBe('words');
    expect(classify('my password').type).toBe('unknown');
    expect(wordProblem(['leader', 'monkee'], wordlist)).toContain('Word 2');
    expect(wordProblem(['leader', 'monkey'], wordlist)).toContain('2 words');
    expect(completions('leader mon', wordlist)).toEqual(['monitor', 'monkey', 'monster', 'month']);
    expect(completions('leader monkey', wordlist)).toEqual([]);
  });
  it('are asked for after writing them down', () => {
    const words = wordlist.slice(0, 24);
    for (let i = 0; i < 50; i++) {
      const q = quiz(words);
      expect(new Set(q.map((x) => x.at)).size).toBe(3);
      for (const { at, options } of q) {
        expect(options).toContain(words[at]);
        expect(new Set(options).size).toBe(6);
      }
    }
  });
});

describe('backup', () => {
  it('names files safely', () => {
    expect(backupFileName('Zoë / ../Ünal')).toMatch(/^yeti-backup-zoe-unal\.txt$/);
    expect(backupFileName('🙂')).toBe('yeti-backup-account.txt');
  });
  it('checks passwords', () => {
    expect(passwordProblem('short', 'short').password).toContain('10');
    expect(passwordProblem('aaaaaaaaaaaa', 'aaaaaaaaaaaa').password).toContain('guess');
    expect(passwordProblem('correct horse', 'correct hrose').repeat).toBeTruthy();
    expect(passwordProblem('correct horse', 'correct horse')).toEqual({});
  });
  it('suggests phrases that can be pictured, and cannot be guessed', () => {
    for (const list of [LOOKS, WHO, DOES, WHAT]) {
      expect(new Set(list).size).toBe(list.length);
      for (const w of list) expect(w).toMatch(/^[a-z]{2,13}$/);
    }
    expect(3 * Math.log2(LOOKS.length) + Math.log2(WHO.length * DOES.length) + 2 * Math.log2(WHAT.length)).toBeGreaterThan(53);
    const all = Array.from({ length: 200 }, suggestPhrase);
    expect(new Set(all).size).toBe(200);
    for (const s of all) {
      expect(s).toMatch(/^([a-z]+ ){5}and [a-z]+ [a-z]+$/);
      expect(passwordProblem(s, s)).toEqual({});
      expect(tidyPhrase(s)).toBe(s);
    }
    expect(tidyPhrase(' Brave otter  paints yellow kettles and tiny ladders. ')).toBe('brave otter paints yellow kettles and tiny ladders');
  });
  it('asks once there is something to lose, then less and less', () => {
    const now = 100 * DAY;
    const a = { kind: 'local' as const, backedUp: false, createdAt: now - 3600_000 };
    expect(shouldRemind(null, 9, undefined, now)).toBe(false);
    expect(shouldRemind(a, 0, undefined, now)).toBe(false);
    expect(shouldRemind(a, 3, undefined, now)).toBe(true);
    expect(shouldRemind({ ...a, createdAt: now - 2 * DAY }, 0, undefined, now)).toBe(true);
    expect(shouldRemind({ ...a, backedUp: true }, 9, undefined, now)).toBe(false);
    expect(shouldRemind({ ...a, kind: 'nip46' }, 9, undefined, now)).toBe(false);
    expect(shouldRemind(a, 9, { shown: 1, last: now - 2 * DAY }, now)).toBe(false);
    expect(shouldRemind(a, 9, { shown: 1, last: now - 4 * DAY }, now)).toBe(true);
    expect(shouldRemind(a, 9, { shown: 9, last: now - 20 * DAY }, now)).toBe(false);
    expect(shouldRemind(a, 9, { shown: 9, last: now - 31 * DAY }, now)).toBe(true);
  });
});

describe('profile fields', () => {
  it('keeps a separate handle, otherwise writes both names', () => {
    expect(nameFields({}, ' Sam ')).toEqual({ name: 'Sam', display_name: 'Sam' });
    expect(nameFields({ name: 'Sam', display_name: 'Sam' }, 'Al')).toEqual({ name: 'Al', display_name: 'Al' });
    expect(nameFields({ name: 'sam', display_name: 'Sam Rivera' }, 'Al')).toEqual({ display_name: 'Al' });
    expect(nameFields({ name: 'sam', display_name: 'Sam Rivera' }, '')).toEqual({ display_name: 'sam' });
  });
  it('only accepts web addresses', () => {
    expect(webAddress('')).toBe('');
    expect(webAddress('example.com/me')).toBe('https://example.com/me');
    expect(webAddress('javascript:alert(1)')).toBeNull();
    expect(webAddress('hello')).toBeNull();
    expect(isAddress('sam@home.example')).toBe(true);
    expect(isAddress('home.example')).toBe(true);
    expect(isAddress('sam@home')).toBe(false);
  });
  it('survives an unreadable profile and drops values that are not text', () => {
    const p = someone();
    expect(rawProfile(p.sign(0, '{oops'))).toEqual({});
    expect(rawProfile(p.sign(0, 'null'))).toEqual({});
    expect(rawProfile(p.sign(0, '{"name":"a","n":3}'))).toEqual({ name: 'a' });
  });
  it('merges into the newest profile on the relays, keeps unknown fields and clears empty ones', async () => {
    const r = await relay();
    const me = someone();
    r.add(me.sign(0, JSON.stringify({ name: 'old', about: 'gone soon', lud16: 'keep@me' }), [], 1000));
    const c = makeClient([r.url]);
    await c.session.importSecret(Buffer.from(me.sk).toString('hex'));
    await c.actions.updateProfile({ name: 'new', about: '' });
    await until(() => r.received.some((e) => e.kind === 0));
    expect(JSON.parse(r.received.find((e) => e.kind === 0)!.content)).toEqual({ name: 'new', lud16: 'keep@me' });
    await c.destroy();
    await r.stop();
  });
});

describe('connections', () => {
  const normalize = (u: string) => normalizeRelayUrl(u);
  it('reads markers and drops unusable addresses', () => {
    const tags = [['r', 'wss://a.example/'], ['r', 'wss://b.example', 'read'], ['r', 'wss://c.example', 'write'], ['r', 'wss://b.example', 'write'], ['r', 'ws://192.168.0.1'], ['p', 'x']];
    expect(parseConnections({ tags }, normalize)).toEqual([
      { url: 'wss://a.example', read: true, write: true },
      { url: 'wss://b.example', read: true, write: true },
      { url: 'wss://c.example', read: false, write: true },
    ]);
  });
  it('shows changes that are still on their way', () => {
    const list = [{ url: 'a', read: true, write: true }, { url: 'b', read: true, write: true }];
    expect(applyChanges(list, { a: null, b: { read: false, write: true }, c: { read: true, write: true } })).toEqual([
      { url: 'b', read: false, write: true },
      { url: 'c', read: true, write: true },
    ]);
  });
});

describe('small things', () => {
  it('knows an iPad from a Mac', () => {
    const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';
    expect(platformOf(mac, 0)).toBe('desktop');
    expect(platformOf(mac, 5)).toBe('ios');
    expect(platformOf('Mozilla/5.0 (Linux; Android 15)', 5)).toBe('android');
  });
  it('crops tall photos towards the top', () => {
    expect(squareOf(400, 200)).toEqual({ x: 100, y: 0, side: 200 });
    expect(squareOf(200, 400)).toEqual({ x: 0, y: 70, side: 200 });
  });
  it('makes a code of the right size with its three corners', () => {
    const g = qr('nostrconnect://' + 'a'.repeat(400));
    expect((g.length - 17) % 4).toBe(0);
    for (const [y, x] of [[0, 0], [0, g.length - 7], [g.length - 7, 0]] as const) expect(g[y]!.slice(x, x + 7)).toEqual(Array(7).fill(true));
    expect(() => qr('a'.repeat(4000))).toThrow('Too long');
  });
  it('uses the media servers someone chose', async () => {
    const c = makeClient([]);
    const pk = await c.session.createAccount();
    expect(mediaServers(c)).toHaveLength(1);
    await c.actions.editList(10063, () => [['server', 'https://media.example/'], ['server', 'javascript:x']]);
    expect(c.store.replaceable(10063, pk)).toBeTruthy();
    expect(mediaServers(c)).toEqual(['https://media.example']);
    await c.destroy();
  });
});
