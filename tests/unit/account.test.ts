import { npubEncode, nsecEncode } from 'nostr-tools/nip19';
import { encrypt } from 'nostr-tools/nip49';
import { describe, expect, it } from 'vitest';
import { backupFile, backupFileName, findBackup, passwordProblem } from '@/features/account/backup';
import { applyChanges, parseConnections } from '@/features/account/connections';
import { classify } from '@/features/account/credentials';
import { squareOf } from '@/features/account/photo';
import { DOES, LOOKS, suggestPhrase, tidyPhrase, WHAT, WHO } from '@/features/account/phrase';
import { platformOf } from '@/features/account/platform';
import { inGroups, pdf } from '@/features/account/paper';
import { isAddress, nameFields, rawProfile, webAddress } from '@/features/account/profile-fields';
import { qr } from '@/features/account/qr';
import { shouldRemind } from '@/features/account/service';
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
  it('takes a backup from paper: as a link, and typed in groups', () => {
    expect(findBackup(`https://a.example/yeti/sign-in#${encrypted}`)).toBe(encrypted);
    const lines = inGroups(encrypted);
    expect(lines[0]).toMatch(/^(\S{4} ){8}\S{4}$/);
    expect(classify(`${lines.join('\n').toUpperCase()}\nand some notes`)).toEqual({ type: 'backup', encrypted });
    expect(findBackup(lines.slice(0, -1).join(' '))).toBeNull();
  });
  it('tells a slip of the pen from a wrong password', async () => {
    const client = makeClient([]);
    const slip = encrypted.slice(0, 50) + (encrypted[50] === 'q' ? 'p' : 'q') + encrypted.slice(51);
    await expect(client.session.importBackup(slip, 'pw')).rejects.toThrow('letter');
    await expect(client.session.importBackup(encrypted, 'wrong')).rejects.toThrow('password');
    expect(await client.session.importBackup(encrypted, 'pw')).toBe(p.pk);
  });
});

describe('backup', () => {
  it('names files safely', () => {
    expect(backupFileName('Zoë / ../Ünal')).toMatch(/^yeti-backup-zoe-unal\.txt$/);
    expect(backupFileName('🙂')).toBe('yeti-backup-account.txt');
  });
  it('makes a page whose table says where everything is', async () => {
    const text = new TextDecoder('latin1').decode(await new Response(pdf(new Uint8Array([255, 216, 0, 10]), 2, 3)).arrayBuffer());
    const table = Number(/startxref\n(\d+)/.exec(text)![1]);
    expect(text.slice(table, table + 4)).toBe('xref');
    const at = [...text.slice(table).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    expect(at.map((n) => text.slice(n, n + 7))).toEqual([1, 2, 3, 4, 5].map((n) => `${n} 0 obj`));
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
