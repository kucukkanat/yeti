import type { EventTemplate, NostrEvent } from '../types.ts';

export type SignerKind = 'local' | 'nip07' | 'nip46';

/**
 * Anything that can act for an account. Methods may take seconds (a remote signer asks a person),
 * so callers update the UI first and handle rejection.
 */
export interface Signer {
  readonly kind: SignerKind;
  readonly pubkey: string;
  signEvent(template: EventTemplate): Promise<NostrEvent>;
  encrypt44(peer: string, text: string): Promise<string>;
  /** Null for items that cannot be decrypted. */
  decrypt44(items: { peer: string; payload: string }[]): Promise<(string | null)[]>;
  /** The older way (NIP-04), for private lists that were written long ago. Null when it cannot be opened. */
  decrypt04?(peer: string, payload: string): Promise<string | null>;
  close?(): void;
}
