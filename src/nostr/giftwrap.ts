import { crypt } from './crypto/index.ts';
import type { Signer } from './signers/types.ts';
import type { NostrEvent, Rumor } from './types.ts';
import { isHex64, Kind } from './types.ts';

/**
 * NIP-17/59 private messages. A rumor (unsigned message) is sealed by the sender and wrapped by a
 * throwaway key, once per recipient. Always include the sender's own pubkey so other devices see it.
 */
export async function wrapMessage(
  signer: Signer,
  message: { kind?: number; content: string; tags: string[][]; created_at: number },
  recipients: string[],
): Promise<{ rumor: Rumor; wraps: { recipient: string; event: NostrEvent }[] }> {
  const base = { kind: message.kind ?? Kind.PrivateMessage, created_at: message.created_at, tags: message.tags, content: message.content, pubkey: signer.pubkey };
  const rumor: Rumor = { ...base, id: await crypt.hash(base) };
  const wraps: { recipient: string; event: NostrEvent }[] = [];
  for (const recipient of new Set([...recipients, signer.pubkey])) {
    const seal = await signer.signEvent({
      kind: Kind.Seal,
      created_at: Math.floor(Date.now() / 1000 - Math.random() * 172800),
      tags: [],
      content: await signer.encrypt44(recipient, JSON.stringify(rumor)),
    });
    wraps.push({ recipient, event: await crypt.giftWrap(seal, recipient) });
  }
  return { rumor, wraps };
}

const parse = (s: string | null | undefined): unknown => {
  try {
    return s ? JSON.parse(s) : null;
  } catch {
    return null;
  }
};
const isRumor = (r: unknown): r is Rumor => {
  const v = r as Partial<Rumor> | null;
  return (
    !!v && typeof v === 'object' && isHex64(v.id) && isHex64(v.pubkey) && Number.isInteger(v.kind) && Number.isInteger(v.created_at) &&
    typeof v.content === 'string' && Array.isArray(v.tags) && v.tags.every((t) => Array.isArray(t) && t.every((x) => typeof x === 'string'))
  );
};

/** Opens wraps in bulk. Null where a wrap is broken, forged or not for this account. */
export async function unwrapMessages(signer: Signer, wraps: NostrEvent[]): Promise<(Rumor | null)[]> {
  const seals = (await signer.decrypt44(wraps.map((w) => ({ peer: w.pubkey, payload: w.content })))).map(parse);
  const sealOk = await Promise.all(seals.map((s) => crypt.checkSeal(s)));
  const good = seals.map((s, i) => (sealOk[i] ? (s as NostrEvent) : null));
  const inner = await signer.decrypt44(good.flatMap((s) => (s ? [{ peer: s.pubkey, payload: s.content }] : [])));
  let n = 0;
  return Promise.all(
    good.map(async (seal) => {
      if (!seal) return null;
      const rumor = parse(inner[n++]);
      // The inner author must be the person who signed the seal, or anyone could write as anyone.
      return isRumor(rumor) && (await crypt.checkRumor(rumor, seal.pubkey)) ? rumor : null;
    }),
  );
}
