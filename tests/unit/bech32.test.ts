import * as lib from 'nostr-tools/nip19';
import { describe, expect, it } from 'vitest';
import { decodeId, naddrEncode, neventEncode, nprofileEncode, npubEncode } from '@/nostr/bech32';

const rnd = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('');
const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)]!;
const relays = () => Array.from({ length: Math.floor(Math.random() * 4) }, () => pick(['wss://nos.lol', 'wss://relay.example.com/some/path?x=1', 'wss://ünï.example', 'wss://a.b']));

describe('ids', () => {
  it('are written and read like the reference library does', () => {
    for (let i = 0; i < 300; i++) {
      const [a, b] = [rnd(32), rnd(32)];
      const r = relays();
      const kind = pick([0, 1, 30023, 39089, 65535]);
      const identifier = pick(['', 'my-list', 'çok güzel 🐑', 'x'.repeat(200)]);
      const all: [string, string][] = [
        [npubEncode(a), lib.npubEncode(a)],
        [nprofileEncode({ pubkey: a, relays: r }), lib.nprofileEncode({ pubkey: a, relays: r })],
        [neventEncode({ id: a, relays: r, author: b, kind }), lib.neventEncode({ id: a, relays: r, author: b, kind })],
        [neventEncode({ id: a }), lib.neventEncode({ id: a })],
        [naddrEncode({ identifier, pubkey: a, kind, relays: r }), lib.naddrEncode({ identifier, pubkey: a, kind, relays: r })],
      ];
      // The order of the parts is free, so what counts is what is read back, by either side.
      for (const [mine, theirs] of all) {
        expect(lib.decode(mine)).toEqual(lib.decode(theirs));
        expect(decodeId(mine)).toEqual(decodeId(theirs));
      }
      expect(all[0]![0]).toBe(all[0]![1]);
      expect(decodeId(all[2]![1])).toEqual({ type: 'nevent', id: a, relays: r, author: b });
      expect(decodeId(all[4]![1])).toEqual({ type: 'naddr', identifier, pubkey: a, kind, relays: r });
      expect(decodeId(lib.noteEncode(b))).toEqual({ type: 'note', id: b });
    }
  });
  it('are refused when anything is wrong with them, and never throw', () => {
    const ok = [lib.npubEncode(rnd(32)), lib.neventEncode({ id: rnd(32), relays: ['wss://nos.lol'] })];
    for (const s of ok)
      for (let i = 0; i < s.length; i++) {
        const c = pick([...'qpzry9x8gf2tvdw0s3jn54khce6mua7l'].filter((x) => x !== s[i]));
        expect(decodeId(s.slice(0, i) + c + s.slice(i + 1))).toBeNull();
      }
    for (const s of ['', '1', 'npub1', 'npub1qqqqqq', 'a1', 'no separator', lib.nsecEncode(crypto.getRandomValues(new Uint8Array(32))), 'npub1' + 'b'.repeat(58), ok[0]!.slice(0, -1), ok[0] + 'q']) expect(decodeId(s)).toBeNull();
  });
  it('agree with the library on random damage', () => {
    const theirs = (s: string) => {
      try {
        return lib.decode(s as 'npub1x').type;
      } catch {
        return null;
      }
    };
    for (let i = 0; i < 500; i++) {
      const s = lib.nprofileEncode({ pubkey: rnd(32), relays: relays() });
      const cut = s.slice(0, Math.floor(Math.random() * s.length));
      expect(decodeId(cut)?.type ?? null).toBe(theirs(cut));
    }
  });
});
