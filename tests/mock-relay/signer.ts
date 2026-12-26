import { decrypt, encrypt, getConversationKey } from 'nostr-tools/nip44';
import { finalizeEvent, getPublicKey, type NostrEvent } from 'nostr-tools/pure';
import type { MockRelay } from './relay.ts';

/** A remote signer (NIP-46) that lives next to a mock relay. For tests only. */
export class MockSigner {
  readonly pubkey: string;
  readonly requests: string[] = [];
  /** Methods to refuse. */
  refuse = new Set<string>();
  /** Say nothing at all. */
  silent = false;
  /** Answer the first request with a page to visit, and the real answer after this many ms. */
  authUrl?: { url: string; delay: number };
  secret = 'open-sesame';
  private seen = new Set<string>();
  private timer: ReturnType<typeof setInterval>;

  private readonly relay: MockRelay;
  private readonly account: Uint8Array;
  private readonly own: Uint8Array;

  /** `account` is the key it signs for; `own` is the signer's own, different one. */
  constructor(relay: MockRelay, account: Uint8Array, own: Uint8Array) {
    this.relay = relay;
    this.account = account;
    this.own = own;
    this.pubkey = getPublicKey(own);
    this.timer = setInterval(() => {
      for (const e of relay.received) if (e.kind === 24133 && !this.seen.has(e.id) && e.tags.some((t) => t[1] === this.pubkey)) this.answer(e);
    }, 10);
  }
  stop() {
    clearInterval(this.timer);
  }
  get link() {
    return `bunker://${this.pubkey}?relay=${encodeURIComponent(this.relay.url)}&secret=${this.secret}`;
  }
  /** Reacts to a nostrconnect:// link, as if its owner had scanned it. */
  scan(uri: string) {
    const u = new URL(uri.replace('nostrconnect://', 'https://'));
    this.say(u.hostname, { id: 'hello', result: u.searchParams.get('secret') });
  }
  say(to: string, message: unknown) {
    const content = encrypt(JSON.stringify(message), getConversationKey(this.own, to));
    this.relay.add(finalizeEvent({ kind: 24133, created_at: Math.floor(Date.now() / 1000), tags: [['p', to]], content }, this.own));
  }
  private answer(e: NostrEvent) {
    this.seen.add(e.id);
    const { id, method, params } = JSON.parse(decrypt(e.content, getConversationKey(this.own, e.pubkey))) as { id: string; method: string; params: string[] };
    this.requests.push(method);
    if (this.silent) return;
    const reply = () => this.say(e.pubkey, { id, ...this.run(method, params) });
    if (this.authUrl) {
      const { url, delay } = this.authUrl;
      delete this.authUrl;
      this.say(e.pubkey, { id, result: 'auth_url', error: url });
      setTimeout(reply, delay);
    } else reply();
  }
  private run(method: string, params: string[]): { result?: string; error?: string } {
    if (this.refuse.has(method)) return { error: 'denied' };
    const [a = '', b = ''] = params;
    try {
      switch (method) {
        case 'connect':
          return b === this.secret ? { result: 'ack' } : { error: 'bad secret' };
        case 'get_public_key':
          return { result: getPublicKey(this.account) };
        case 'sign_event':
          return { result: JSON.stringify(finalizeEvent(JSON.parse(a) as Parameters<typeof finalizeEvent>[0], this.account)) };
        case 'nip44_encrypt':
          return { result: encrypt(b, getConversationKey(this.account, a)) };
        case 'nip44_decrypt':
          return { result: decrypt(b, getConversationKey(this.account, a)) };
        default:
          return { error: 'unknown method' };
      }
    } catch {
      return { error: 'failed' };
    }
  }
}
