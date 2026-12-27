import { intact } from './bech32.ts';
import { createStore } from '../lib/store.ts';
import { crypt } from './crypto/index.ts';
import { localSigner } from './signers/local.ts';
import type { Signer, SignerKind } from './signers/types.ts';

export interface Account {
  pubkey: string;
  kind: SignerKind;
  createdAt: number;
  /** False until the owner has saved a backup. Only meaningful for local accounts. */
  backedUp: boolean;
  /**
   * Made on this device a moment ago, so there cannot be anything on relays to protect when editing lists.
   * Never saved, and gone as soon as the key may be in use somewhere else.
   */
  fresh?: boolean;
  /** Made on this device, not brought here. Stays. */
  made?: boolean;
  /** Non-secret connection details for external signers. */
  data?: Record<string, string>;
}
export interface SessionState {
  accounts: Account[];
  active: string | null;
}
interface Saved extends SessionState {
  /** When accounts were signed out here, so that another open tab does not bring them back. */
  gone: Record<string, number>;
}
/** Long enough for the first steps, also without a connection. */
const FRESH_MS = 5 * 60000;
type KeyValue = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const memory = (): KeyValue => {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
};

/**
 * Who is signed in. The account list is public data kept in localStorage so the first paint knows
 * the answer synchronously; keys are in the encrypted keystore.
 */
export class Session {
  readonly state;
  private signers = new Map<string, Promise<Signer>>();
  private readonly storage: KeyValue;

  constructor(
    private readonly key: string,
    storage?: KeyValue,
  ) {
    this.storage = storage ?? (typeof localStorage === 'undefined' ? memory() : localStorage);
    const { accounts, active } = this.read();
    this.state = createStore<SessionState>({ accounts, active });
    if (typeof window !== 'undefined')
      window.addEventListener('storage', (e) => {
        // A null key means that everything was cleared.
        if (e.key === this.key || e.key === null) this.sync();
      });
  }

  private read(): Saved {
    try {
      const s = JSON.parse(this.storage.getItem(this.key) ?? 'null') as Partial<Saved> | null;
      if (s && Array.isArray(s.accounts)) return { accounts: s.accounts.map(({ fresh: _fresh, ...a }) => a), active: s.active ?? null, gone: s.gone ?? {} };
    } catch {
      // Fall through to signed out.
    }
    return { accounts: [], active: null, gone: {} };
  }

  /** What this tab knows together with what other tabs have saved. The account in use stays the one in use here. */
  private merged(): Saved {
    const mine = this.state.get();
    const saved = this.read();
    const all = new Map(saved.accounts.map((a) => [a.pubkey, a]));
    for (const a of mine.accounts) {
      const other = all.get(a.pubkey);
      all.set(a.pubkey, other ? { ...other, ...a, backedUp: a.backedUp || other.backedUp } : a);
    }
    const accounts = [...all.values()].filter((a) => a.createdAt > (saved.gone[a.pubkey] ?? 0));
    const has = (p: string | null) => accounts.some((a) => a.pubkey === p);
    const active = has(mine.active) ? mine.active : mine.active && has(saved.active) ? saved.active : mine.active ? (accounts[0]?.pubkey ?? null) : null;
    return { accounts, active, gone: saved.gone };
  }
  /** Takes over what another tab changed. */
  private sync() {
    const { accounts, active } = this.merged();
    for (const pubkey of this.signers.keys()) if (!accounts.some((a) => a.pubkey === pubkey)) this.signers.delete(pubkey);
    this.state.set({ accounts, active });
  }
  /** The only way to change the list. Tabs share one copy in storage, so each change starts from what is there now. */
  private commit(change: (s: Saved) => Saved) {
    const { accounts, active, gone } = change(this.merged());
    this.state.set({ accounts, active });
    try {
      this.storage.setItem(this.key, JSON.stringify({ accounts: accounts.map(({ fresh: _fresh, ...a }) => a), active, gone } satisfies Saved));
    } catch {
      // Storage full or blocked: the session still works until the app closes.
    }
  }

  /** Every key on this device belongs to an account, even if the account list lost it. */
  async recover(): Promise<void> {
    const keys = (await crypt.listKeys().catch(() => [])).filter((k) => /^[0-9a-f]{64}$/.test(k));
    const { accounts, gone } = this.merged();
    const lost = keys.filter((k) => !gone[k] && !accounts.some((a) => a.pubkey === k));
    if (!lost.length) return;
    this.commit((s) => ({
      ...s,
      accounts: [...s.accounts, ...lost.map((pubkey): Account => ({ pubkey, kind: 'local', createdAt: Date.now(), backedUp: false }))],
      active: s.active ?? s.accounts[0]?.pubkey ?? lost[0]!,
    }));
  }

  get account(): Account | null {
    const { accounts, active } = this.state.get();
    return accounts.find((a) => a.pubkey === active) ?? null;
  }
  get pubkey(): string | null {
    return this.state.get().active;
  }

  /** True while nothing about the account in use can exist anywhere else. */
  get isFresh(): boolean {
    const a = this.account;
    return !!a?.fresh && Date.now() - a.createdAt < FRESH_MS;
  }

  /** Rejects when signed out or when the signer cannot be opened. */
  async signer(): Promise<Signer> {
    const a = this.account;
    if (!a) throw new Error('Sign in to do this.');
    let s = this.signers.get(a.pubkey);
    if (!s) {
      s = this.open(a);
      this.signers.set(a.pubkey, s);
      s.catch(() => this.signers.delete(a.pubkey));
    }
    return s;
  }
  private async open(a: Account): Promise<Signer> {
    switch (a.kind) {
      case 'local':
        return localSigner(a.pubkey);
      case 'nip07':
        return (await import('./signers/nip07.ts')).openSigner(a.pubkey);
      case 'nip46':
        return (await import('./signers/nip46.ts')).openSigner(a.pubkey, a.data ?? {});
    }
  }

  private add(account: Account) {
    this.commit((s) => {
      const old = s.accounts.find((a) => a.pubkey === account.pubkey);
      const merged = old
        ? { ...account, backedUp: old.backedUp || account.backedUp, createdAt: old.createdAt }
        : { ...account, createdAt: Math.max(account.createdAt, (s.gone[account.pubkey] ?? 0) + 1) };
      return { ...s, accounts: [...s.accounts.filter((a) => a.pubkey !== account.pubkey), merged], active: account.pubkey };
    });
    // Ask the browser not to evict the only copy of someone's key.
    if (typeof navigator !== 'undefined') void navigator.storage?.persist?.().catch(() => false);
    return account.pubkey;
  }

  async createAccount(): Promise<string> {
    const pubkey = await crypt.createKey();
    return this.add({ pubkey, kind: 'local', createdAt: Date.now(), backedUp: false, fresh: true, made: true });
  }
  /** nsec or hex. They already hold a copy, so it counts as backed up. */
  async importSecret(text: string): Promise<string> {
    const pubkey = await crypt.importSecret(text).catch(() => {
      throw new Error('That is not an account key. It should start with nsec1.');
    });
    return this.add({ pubkey, kind: 'local', createdAt: Date.now(), backedUp: true });
  }
  async importBackup(ncryptsec: string, password: string): Promise<string> {
    if (!/^\s*ncryptsec1/i.test(ncryptsec)) throw new Error('That is not a backup. It should start with ncryptsec1.');
    if (!intact(ncryptsec.trim().toLowerCase())) throw new Error('There is a letter wrong or missing in this backup. Compare it with the original.');
    const pubkey = await crypt.importEncrypted(ncryptsec, password).catch(() => {
      throw new Error('That password does not open this backup. Check it and try again.');
    });
    return this.add({ pubkey, kind: 'local', createdAt: Date.now(), backedUp: true });
  }
  /** Whose account some words may be. The first is how this app writes them, the second how others do (NIP-06). */
  readWords = (words: string): Promise<string[]> =>
    crypt.readWords(words).catch(() => {
      throw new Error('These words do not belong together. One is wrong, or two have changed places.');
    });
  async importWords(words: string, pubkey: string): Promise<string> {
    await crypt.importWords(words, pubkey);
    return this.add({ pubkey, kind: 'local', createdAt: Date.now(), backedUp: true });
  }
  /** For extension and remote signers. `data` must not contain secrets. */
  addExternal(signer: Signer, data?: Record<string, string>): string {
    this.signers.set(signer.pubkey, Promise.resolve(signer));
    return this.add({ pubkey: signer.pubkey, kind: signer.kind, createdAt: Date.now(), backedUp: true, ...(data ? { data } : {}) });
  }

  /** NIP-49 text. Call markBackedUp once the person has actually saved it. */
  exportBackup = (password: string): Promise<string> => crypt.exportEncrypted(this.leaving(), password);
  /** The key itself as 24 words (BIP-39). Call markBackedUp once they are on paper. */
  exportWords = (): Promise<string> => crypt.exportWords(this.leaving());
  /** The raw key. Only for the Advanced screen, after a clear warning. */
  exportSecret = (): Promise<string> => crypt.exportSecret(this.leaving());
  /** Once the key has left, another device may edit the same lists. */
  private leaving(): string {
    const pubkey = this.localKey();
    if (this.account?.fresh) this.patch(pubkey, { fresh: false });
    return pubkey;
  }
  private localKey(): string {
    const a = this.account;
    if (a?.kind !== 'local') throw new Error('This account keeps its key somewhere else, so there is nothing to export here.');
    return a.pubkey;
  }

  private patch(pubkey: string, p: Partial<Account>) {
    this.commit((s) => ({ ...s, accounts: s.accounts.map((a) => (a.pubkey === pubkey ? { ...a, ...p } : a)) }));
  }
  markBackedUp() {
    if (this.pubkey) this.patch(this.pubkey, { backedUp: true, fresh: false });
  }

  switchTo(pubkey: string) {
    if (this.merged().accounts.some((a) => a.pubkey === pubkey)) this.commit((s) => ({ ...s, active: pubkey }));
  }

  /** Removes the account and its key from this device. */
  async signOut(pubkey = this.pubkey): Promise<void> {
    if (!pubkey) return;
    const signer = this.signers.get(pubkey);
    this.signers.delete(pubkey);
    void signer?.then((s) => s.close?.()).catch(() => undefined);
    await crypt.forgetKey(pubkey);
    // Remote signer sessions have a key of their own.
    const sessionKey = this.state.get().accounts.find((a) => a.pubkey === pubkey)?.data?.['key'];
    if (sessionKey?.startsWith('nip46:')) await crypt.forgetKey(sessionKey);
    await crypt.sealDelete(`${pubkey}:`);
    this.commit((s) => {
      const accounts = s.accounts.filter((a) => a.pubkey !== pubkey);
      const at = s.accounts.find((a) => a.pubkey === pubkey)?.createdAt ?? 0;
      return { accounts, active: s.active === pubkey ? (accounts[0]?.pubkey ?? null) : s.active, gone: { ...s.gone, [pubkey]: Math.max(Date.now(), at) } };
    });
  }
}
