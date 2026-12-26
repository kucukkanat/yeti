import { createStore } from '../lib/store.ts';
import { lookUpAddress } from '../lib/nip05.ts';
import type { Database } from './db.ts';

/** Who a website says the address belongs to. Null: nobody. Undefined: it did not say, or does not let browsers ask. */
interface Answer {
  owner: string | null | undefined;
  at: number;
}
const HOUR = 3600000;
const LASTS = { found: 7 * 24 * HOUR, missing: 24 * HOUR, silent: HOUR };
const AT_ONCE = 4;
const KEEP = 500;
const KEY = 'addresses';
/** A real domain name. No ports and no numbers, or a profile could make this device knock on doors at home. */
const VALID = /^(?:[a-z0-9._+-]+@)?(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/;
const LOCAL = /\.(local|localhost|internal|lan|home|arpa|onion)$/;
const full = (address: string) => {
  const a = address.trim().toLowerCase();
  return VALID.test(a) && !LOCAL.test(a) ? (a.includes('@') ? a : `_@${a}`) : null;
};

/** Checks claimed addresses (NIP-05), few at a time and only when asked, and remembers the answers. */
export class Addresses {
  /** Bumps when an answer is in. */
  readonly version = createStore(0);
  private answers = new Map<string, Answer>();
  private queue: string[] = [];
  private busy = new Set<string>();
  private ready?: Promise<void>;
  private saveTimer?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly db: Database,
    private readonly lookUp: typeof lookUpAddress = lookUpAddress,
  ) {}

  private valid(a: Answer | undefined) {
    return !!a && Date.now() - a.at < (a.owner ? LASTS.found : a.owner === null ? LASTS.missing : LASTS.silent);
  }
  /** True: confirmed. False: belongs to someone else or to nobody. Null: the website cannot be asked. Undefined: not known yet. */
  verdict(pubkey: string, address: string | undefined): boolean | null | undefined {
    const key = address && full(address);
    if (!key) return false;
    const a = this.answers.get(key);
    if (!this.valid(a)) return undefined;
    return a!.owner === undefined ? null : a!.owner === pubkey;
  }

  check = (address: string): void => {
    const key = full(address);
    if (!key) return;
    this.ready ??= this.recall();
    void this.ready.then(() => {
      if (this.valid(this.answers.get(key)) || this.busy.has(key) || this.queue.includes(key)) return;
      // Not the website's fault. The next one to look asks again.
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      this.queue.push(key);
      this.next();
    });
  };
  private next() {
    while (this.busy.size < AT_ONCE && this.queue.length) {
      const key = this.queue.shift()!;
      this.busy.add(key);
      void this.lookUp(key).then((r) => {
        this.busy.delete(key);
        this.answers.set(key, { owner: r.state === 'found' ? r.pubkey : r.state === 'missing' ? null : undefined, at: Date.now() });
        this.version.set((n) => n + 1);
        this.save();
        this.next();
      });
    }
  }

  private async recall() {
    for (const [k, a] of (await this.db.get<[string, Answer][]>(KEY)) ?? []) if (this.valid(a)) this.answers.set(k, a);
    if (this.answers.size) this.version.set((n) => n + 1);
  }
  private save() {
    this.saveTimer ??= setTimeout(() => {
      this.saveTimer = undefined;
      void this.db.set(KEY, [...this.answers].filter(([, a]) => a.owner !== undefined).sort((a, b) => b[1].at - a[1].at).slice(0, KEEP));
    }, 2000);
  }
  stop() {
    clearTimeout(this.saveTimer);
    this.queue = [];
  }
}
