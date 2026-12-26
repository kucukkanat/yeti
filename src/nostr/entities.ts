import { decodeId, naddrEncode, neventEncode, nprofileEncode, npubEncode } from './bech32.ts';
import { isHex64 } from './types.ts';

export type Entity =
  | { type: 'profile'; pubkey: string; relays: string[] }
  | { type: 'event'; id: string; relays: string[]; author?: string }
  | { type: 'address'; kind: number; pubkey: string; identifier: string; relays: string[] };

/** Decodes npub, nprofile, note, nevent and naddr, with or without nostr:. Also accepts hex as a pubkey. Null for anything else, including secrets. */
export function parseEntity(input: string): Entity | null {
  const t = input.trim().replace(/^(web\+)?nostr:(\/\/)?/i, '');
  if (isHex64(t as unknown)) return { type: 'profile', pubkey: t, relays: [] };
  if (t.length > 1500 || !/^(npub|nprofile|note|nevent|naddr)1/i.test(t)) return null;
  const d = decodeId(t.toLowerCase());
  switch (d?.type) {
    case 'npub':
      return { type: 'profile', pubkey: d.id, relays: [] };
    case 'nprofile':
      return { type: 'profile', pubkey: d.pubkey, relays: d.relays };
    case 'note':
      return { type: 'event', id: d.id, relays: [] };
    case 'nevent':
      return { type: 'event', id: d.id, relays: d.relays, ...(d.author ? { author: d.author } : {}) };
    case 'naddr':
      return { type: 'address', kind: d.kind, pubkey: d.pubkey, identifier: d.identifier, relays: d.relays };
    default:
      return null;
  }
}

export const npub = (pubkey: string) => npubEncode(pubkey);
export const nprofile = (pubkey: string, relays: string[] = []) => nprofileEncode({ pubkey, relays: relays.slice(0, 2) });
export const nevent = (id: string, relays: string[] = [], author?: string) =>
  neventEncode({ id, relays: relays.slice(0, 2), ...(author ? { author } : {}) });
export const naddr = (kind: number, pubkey: string, identifier: string, relays: string[] = []) =>
  naddrEncode({ kind, pubkey, identifier, relays: relays.slice(0, 2) });
/** What people without a name are called. No codes on the everyday screens: only the last four letters tell them apart. */
export const nameless = (pubkey: string) => `Yeti ${npub(pubkey).slice(-4)}`;
/** npub1abc…wxyz for Advanced screens. */
export const shortNpub = (pubkey: string) => {
  const n = npub(pubkey);
  return `${n.slice(0, 9)}…${n.slice(-4)}`;
};
