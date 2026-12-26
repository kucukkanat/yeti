import { ALLOW_LOCAL, APP_NAME } from '../../config.ts';
import { crypt } from '../crypto/index.ts';
import { Pool, type PoolSub } from '../pool.ts';
import { safeUrl } from '../profile.ts';
import type { RelayOptions } from '../relay.ts';
import { normalizeRelayUrl } from '../relay-url.ts';
import type { EventTemplate, NostrEvent } from '../types.ts';
import { isEventShape, isHex64 } from '../types.ts';
import type { Signer } from './types.ts';

/**
 * NIP-46: the key lives in another app or service and we ask it to sign, over relays.
 * The session has a throwaway key of its own, which stays in the crypto worker and its keystore.
 */
const KIND = 24133;
/** Everything the app publishes, so a signer can ask its owner once instead of for every note. */
const PERMISSIONS = [...[0, 1, 3, 5, 6, 7, 13, 16, 1018, 1068, 1984, 10000, 10001, 10002, 10003, 10050, 10063, 22242, 24242, 27235, 30000].map((k) => `sign_event:${k}`), 'nip44_encrypt', 'nip44_decrypt', 'nip04_decrypt'].join(',');

export interface RemoteOptions {
  /** The signer wants its owner to visit this page first. */
  onauth?: (url: string) => void;
  /** Wait for one answer. A person may have to pick up their phone. */
  timeout?: number;
  allowLocal?: boolean;
  relayOptions?: RelayOptions;
}
/** What is remembered with the account. Nothing in it is secret: `key` is the name of the session key. */
export interface RemoteData extends Record<string, string> {
  remote: string;
  relays: string;
  key: string;
  client: string;
}
export interface Connected {
  signer: Signer;
  data: RemoteData;
}

/** The signer answered, and the answer was no. */
export class Refused extends Error {}

interface Pending {
  resolve(result: string): void;
  reject(e: Error): void;
  extend(): void;
}

const random = (bytes: number) => [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
const SILENT = 'Your signer did not answer. Open it, then try again.';

class Channel {
  private readonly pool: Pool;
  private sub?: PoolSub;
  private idle?: ReturnType<typeof setTimeout>;
  private pending = new Map<string, Pending>();
  private seen = new Set<string>();
  private stopped = false;
  /** Gets answers from anyone until the signer is known. */
  onhello?: (from: string, result: string) => void;

  constructor(
    readonly key: string,
    readonly client: string,
    readonly relays: string[],
    public remote: string | null,
    private readonly opts: RemoteOptions,
  ) {
    this.pool = new Pool({ ...opts.relayOptions, allowLocal: opts.allowLocal ?? ALLOW_LOCAL, auth: (_url, t) => this.sign(t) });
  }

  private sign = async (t: EventTemplate): Promise<NostrEvent> => ({ ...(await crypt.sign(this.key, t)), pubkey: this.client });

  /** Answers are not stored by relays, so this has to be open before anything is asked. The window allows for clocks that disagree. */
  listen() {
    clearTimeout(this.idle);
    this.sub ??= this.pool.subscribe(
      this.relays.map((url) => ({ url, filters: [{ kinds: [KIND], '#p': [this.client], since: Math.floor(Date.now() / 1000) - 300 }] })),
      { onevent: (e) => void this.receive(e) },
    );
  }
  private relax() {
    clearTimeout(this.idle);
    if (this.pending.size || this.onhello || this.stopped) return;
    this.idle = setTimeout(() => {
      this.sub?.close();
      delete this.sub;
    }, 20000);
  }

  private async receive(e: NostrEvent) {
    if (this.seen.has(e.id) || (this.remote && e.pubkey !== this.remote)) return;
    if (this.seen.size > 500) this.seen.clear();
    this.seen.add(e.id);
    if (!(await crypt.verify([e]))[0]) return;
    const [text] = await crypt.decrypt44(this.key, [{ peer: e.pubkey, payload: e.content }]);
    let m: { id?: unknown; result?: unknown; error?: unknown };
    try {
      m = JSON.parse(text ?? 'null') ?? {};
    } catch {
      return;
    }
    const result = typeof m.result === 'string' ? m.result : '';
    if (!this.remote) return this.onhello?.(e.pubkey, result);
    const p = this.pending.get(String(m.id));
    if (!p) return;
    if (result === 'auth_url') {
      const url = safeUrl(m.error);
      if (url) {
        p.extend();
        this.opts.onauth?.(url);
      }
    } else if (m.error) p.reject(new Refused('Your signer said no to this.'));
    else p.resolve(result);
  }

  async request(method: string, params: string[], timeout = this.opts.timeout ?? 60000): Promise<string> {
    if (this.stopped) throw new Error('This account is signed out.');
    const { remote } = this;
    if (!remote) throw new Error(SILENT);
    this.listen();
    const id = random(8);
    const content = await crypt.encrypt44(this.key, remote, JSON.stringify({ id, method, params }));
    const event = await this.sign({ kind: KIND, created_at: Math.floor(Date.now() / 1000), tags: [['p', remote]], content });
    return new Promise<string>((resolve, reject) => {
      const finish = <T>(f: (v: T) => void) => (v: T) => {
        clearTimeout(timer);
        this.pending.delete(id);
        this.relax();
        f(v);
      };
      const fail = finish(reject);
      let timer = setTimeout(() => fail(new Error(SILENT)), timeout);
      this.pending.set(id, {
        resolve: finish(resolve),
        reject: fail,
        extend: () => {
          clearTimeout(timer);
          timer = setTimeout(() => fail(new Error(SILENT)), Math.max(timeout, 300000));
        },
      });
      void Promise.all(this.relays.map((url) => this.pool.publish(url, event))).then((r) => {
        // An answer can beat the relay's receipt, in which case this does nothing.
        if (this.pending.has(id) && !r.some((x) => x.ok)) fail(new Error('Your signer cannot be reached. Check your connection, then try again.'));
      });
    });
  }

  close() {
    this.stopped = true;
    clearTimeout(this.idle);
    delete this.onhello;
    for (const p of [...this.pending.values()]) p.reject(new Error('This account is signed out.'));
    clearTimeout(this.idle);
    this.sub?.close();
    this.pool.destroy();
  }
}

function remoteSigner(channel: Channel, pubkey: string): Signer {
  return {
    kind: 'nip46',
    pubkey,
    async signEvent(t) {
      const answer = await channel.request('sign_event', [JSON.stringify(t)]);
      let e: unknown;
      try {
        e = JSON.parse(answer);
      } catch {
        // Handled below.
      }
      // Trust the signature, not the messenger: it must be this account, and what we asked for.
      if (!isEventShape(e) || e.kind !== t.kind || e.content !== t.content || JSON.stringify(e.tags) !== JSON.stringify(t.tags) || !(await crypt.verify([e]))[0])
        throw new Error('Your signer sent back something unexpected, so nothing was posted.');
      if (e.pubkey !== pubkey) throw new Error('Your signer is using a different account. Switch it back and try again.');
      const { id, created_at, kind, tags, content, sig } = e;
      return { id, pubkey, created_at, kind, tags, content, sig };
    },
    encrypt44: (peer, text) => channel.request('nip44_encrypt', [peer, text]),
    async decrypt44(items) {
      const out: (string | null)[] = items.map(() => null);
      let next = 0;
      const work = async () => {
        while (next < items.length) {
          const i = next++;
          const { peer, payload } = items[i]!;
          // Silence is not a verdict on the message, so it rejects the batch and can be tried again.
          out[i] = await channel.request('nip44_decrypt', [peer, payload]).catch((e: unknown) => {
            if (e instanceof Refused) return null;
            throw e;
          });
        }
      };
      await Promise.all([work(), work(), work(), work()]);
      return out;
    },
    decrypt04: (peer, payload) =>
      channel.request('nip04_decrypt', [peer, payload]).catch((e: unknown) => {
        if (e instanceof Refused) return null;
        throw e;
      }),
    close: () => channel.close(),
  };
}

/** Restores an account after a restart. Nothing is sent until something needs signing. */
export async function openSigner(pubkey: string, data: Record<string, string>, opts: RemoteOptions = {}): Promise<Signer> {
  const { remote, relays, key, client } = data;
  if (!isHex64(remote) || !isHex64(client) || !relays || !key) throw new Error('The connection to your signer is incomplete. Sign in again.');
  return remoteSigner(new Channel(key, client, relays.split(' '), remote, opts), pubkey);
}

async function finish(channel: Channel): Promise<Connected> {
  const pubkey = await channel.request('get_public_key', []);
  if (!isHex64(pubkey)) throw new Error('Your signer did not say which account to use.');
  return { signer: remoteSigner(channel, pubkey), data: { remote: channel.remote!, relays: channel.relays.join(' '), key: channel.key, client: channel.client } };
}
/** Closes the connection and forgets its key. */
async function abandon(channel: Channel) {
  channel.close();
  await crypt.forgetKey(channel.key).catch(() => undefined);
}

export interface BunkerLink {
  remote: string;
  relays: string[];
  secret: string;
}
/** bunker://<pubkey>?relay=…&secret=… Null when it is something else or has no usable relay. */
export function parseBunker(input: string, allowLocal = ALLOW_LOCAL): BunkerLink | null {
  const m = /^bunker:\/\/([0-9a-f]{64})\/?\?(.*)$/i.exec(input.trim());
  if (!m) return null;
  const q = new URLSearchParams(m[2]);
  const relays = [...new Set(q.getAll('relay').flatMap((r) => normalizeRelayUrl(r, allowLocal) ?? []))].slice(0, 5);
  return relays.length ? { remote: m[1]!.toLowerCase(), relays, secret: q.get('secret') ?? '' } : null;
}

/** Signs in with a link copied from a signer. */
export async function connectBunker(input: string, opts: RemoteOptions = {}): Promise<Connected> {
  const link = parseBunker(input, opts.allowLocal);
  if (!link) throw new Error('That signer link is not complete. Copy it again from your signer.');
  const key = `nip46:${random(12)}`;
  const channel = new Channel(key, await crypt.createSessionKey(key), link.relays, link.remote, opts);
  try {
    const answer = await channel.request('connect', [link.remote, link.secret, PERMISSIONS]);
    if (answer !== 'ack' && answer !== link.secret) throw new Error('Your signer did not accept this link. Make a new one and try again.');
    return await finish(channel);
  } catch (e) {
    await abandon(channel);
    throw e instanceof Refused ? new Error('Your signer did not accept this link. Make a new one and try again.') : e;
  }
}

export interface Invitation {
  /** nostrconnect:// link, to open in a signer or show as a code. */
  uri: string;
  /** Settles once a signer has answered. */
  connected: Promise<Connected>;
  cancel(): void;
}
/** The other way round: we show a link and the signer comes to us. */
export async function invite(relays: string[], opts: RemoteOptions = {}): Promise<Invitation> {
  const key = `nip46:${random(12)}`;
  const client = await crypt.createSessionKey(key);
  const secret = random(16);
  const channel = new Channel(key, client, relays, null, opts);
  const q = new URLSearchParams([...relays.map((r) => ['relay', r]), ['secret', secret], ['perms', PERMISSIONS], ['name', APP_NAME]]);
  let cancel: () => void = () => undefined;
  const connected = new Promise<Connected>((resolve, reject) => {
    let answered = false;
    cancel = () => {
      reject(new Error('Cancelled.'));
      void abandon(channel);
    };
    channel.onhello = (from, result) => {
      // Only a signer that has seen the link knows the secret.
      if (answered || result !== secret) return;
      answered = true;
      channel.remote = from;
      delete channel.onhello;
      finish(channel).then(resolve, (e: unknown) => {
        void abandon(channel);
        reject(e as Error);
      });
    };
    channel.listen();
  });
  connected.catch(() => undefined);
  // Some signers read "+" literally. The other three are fine as they are and make a much simpler QR code.
  const query = q.toString().replace(/\+/g, '%20').replace(/%2C/g, ',').replace(/%3A/g, ':').replace(/%2F/g, '/');
  return { uri: `nostrconnect://${client}?${query}`, connected, cancel: () => cancel() };
}
