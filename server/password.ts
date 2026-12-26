import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { Store } from './store.ts';

interface Saved {
  salt: string;
  hash: string;
  /** Which ADMIN_PASSWORD was in force when this was chosen. */
  over: string;
}
export const SHORTEST = 12;
const sha256 = (s: string) => createHash('sha256').update(s).digest();
const stretch = (password: string, salt: string) => new Promise<Buffer>((resolve, reject) => scrypt(password, salt, 32, (e, k) => (e ? reject(e) : resolve(k))));

/**
 * The password starts as ADMIN_PASSWORD and can be changed in the admin page. Setting a different ADMIN_PASSWORD takes
 * over again: that is the way back in for someone who forgot theirs.
 */
export class Password {
  private readonly store: Store;
  private readonly first: string;

  constructor(store: Store, first: string) {
    this.store = store;
    this.first = first;
  }
  private get mark() {
    return sha256(`password ${this.first}`).toString('hex');
  }
  private get saved() {
    const s = this.store.get<Saved>('password');
    return s?.over === this.mark ? s : undefined;
  }
  /** Differs for every password, so that a new one ends the sessions of the old. */
  get version(): string {
    return this.saved?.hash ?? this.first;
  }
  async matches(input: unknown): Promise<boolean> {
    if (typeof input !== 'string' || input.length > 1000) return false;
    const s = this.saved;
    return s ? timingSafeEqual(await stretch(input, s.salt), Buffer.from(s.hash, 'hex')) : timingSafeEqual(sha256(input), sha256(this.first));
  }
  async change(next: string) {
    const salt = randomBytes(16).toString('hex');
    this.store.set('password', { salt, hash: (await stretch(next, salt)).toString('hex'), over: this.mark } satisfies Saved);
  }
}
