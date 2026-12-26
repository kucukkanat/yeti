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
  /** Made on this device, so there is nothing older on relays to protect when editing lists. */
  fresh?: boolean;
  /** Non-secret connection details for external signers. */
  data?: Record<string, string>;
}
export interface SessionState {
  accounts: Account[];
  active: string | null;
}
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
  /** Lets the client purge per-account data. */
  onsignout?: (pubkey: string) => void;

  constructor(
    private readonly key: string,
    storage?: KeyValue,
  ) {
    this.storage = storage ?? (typeof localStorage === 'undefined' ? memory() : localStorage);
    this.state = createStore<SessionState>(this.read());
    this.state.subscribe(() => {
      try {
        this.storage.setItem(this.key, JSON.stringify(this.state.get()));
      } catch {
        // Storage full or blocked: the session still works until the app closes.
      }
    });
  }

  private read(): SessionState {
    try {
      const s = JSON.parse(this.storage.getItem(this.key) ?? 'null') as SessionState | null;
      if (s && Array.isArray(s.accounts)) return s;
    } catch {
      // Fall through to signed out.
    }
    return { accounts: [], active: null };
  }

  /** If the account list was lost but keys survive, bring the accounts back. */
  async recover(): Promise<void> {
    if (this.state.get().accounts.length) return;
    const keys = (await crypt.listKeys().catch(() => [])).filter((k) => /^[0-9a-f]{64}$/.test(k));
    if (keys.length && !this.state.get().accounts.length)
      this.state.set({ accounts: keys.map((pubkey) => ({ pubkey, kind: 'local', createdAt: Date.now(), backedUp: false })), active: keys[0]! });
  }

  get account(): Account | null {
    const { accounts, active } = this.state.get();
    return accounts.find((a) => a.pubkey === active) ?? null;
  }
  get pubkey(): string | null {
    return this.state.get().active;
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
    this.state.set((s) => {
      const old = s.accounts.find((a) => a.pubkey === account.pubkey);
      const merged = old ? { ...account, backedUp: old.backedUp || account.backedUp, createdAt: old.createdAt } : account;
      return { accounts: [...s.accounts.filter((a) => a.pubkey !== account.pubkey), merged], active: account.pubkey };
    });
    // Ask the browser not to evict the only copy of someone's key.
    if (typeof navigator !== 'undefined') void navigator.storage?.persist?.().catch(() => false);
    return account.pubkey;
  }

  async createAccount(): Promise<string> {
    const pubkey = await crypt.createKey();
    return this.add({ pubkey, kind: 'local', createdAt: Date.now(), backedUp: false, fresh: true });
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
    const pubkey = await crypt.importEncrypted(ncryptsec, password).catch(() => {
      throw new Error('That password does not open this backup. Check it and try again.');
    });
    return this.add({ pubkey, kind: 'local', createdAt: Date.now(), backedUp: true });
  }
  /** For extension and remote signers. `data` must not contain secrets. */
  addExternal(signer: Signer, data?: Record<string, string>): string {
    this.signers.set(signer.pubkey, Promise.resolve(signer));
    return this.add({ pubkey: signer.pubkey, kind: signer.kind, createdAt: Date.now(), backedUp: true, ...(data ? { data } : {}) });
  }

  /** NIP-49 text. Call markBackedUp once the person has actually saved it. */
  exportBackup = (password: string): Promise<string> => crypt.exportEncrypted(this.localKey(), password);
  /** The raw key. Only for the Advanced screen, after a clear warning. */
  exportSecret = (): Promise<string> => crypt.exportSecret(this.localKey());
  private localKey(): string {
    const a = this.account;
    if (a?.kind !== 'local') throw new Error('This account keeps its key somewhere else, so there is nothing to export here.');
    return a.pubkey;
  }

  private patch(pubkey: string, p: Partial<Account>) {
    this.state.set((s) => ({ ...s, accounts: s.accounts.map((a) => (a.pubkey === pubkey ? { ...a, ...p } : a)) }));
  }
  markBackedUp() {
    if (this.pubkey) this.patch(this.pubkey, { backedUp: true });
  }

  switchTo(pubkey: string) {
    if (this.state.get().accounts.some((a) => a.pubkey === pubkey)) this.state.set((s) => ({ ...s, active: pubkey }));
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
    this.state.set((s) => {
      const accounts = s.accounts.filter((a) => a.pubkey !== pubkey);
      return { accounts, active: s.active === pubkey ? (accounts[0]?.pubkey ?? null) : s.active };
    });
    this.onsignout?.(pubkey);
  }
}
