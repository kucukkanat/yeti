import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

export interface Prefs {
  replies: boolean;
  mentions: boolean;
  /** Likes and reposts. */
  likes: boolean;
  /** That a private message came. Missing for devices from before there was a choice. */
  messages?: boolean;
}
export interface Device {
  /** Stands for the endpoint, which is a secret, in the admin page. */
  id: string;
  pubkey: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  prefs: Prefs;
  relays: string[];
  /** Where private messages for this person are delivered. */
  dmRelays: string[];
  /** Seconds. */
  created: number;
  lastSent: number;
}
export interface Settings {
  /** Everything keeps running, but nothing is sent. */
  paused: boolean;
  registration: 'open' | 'list' | 'closed';
  /** Public keys that may register when registration is `list`. */
  allowed: string[];
  /** Read for everyone. */
  relays: string[];
  maxRelays: number;
  /** Most notifications per person and hour. */
  hourly: number;
}
export const DEFAULTS: Settings = {
  paused: false,
  registration: 'open',
  allowed: [],
  relays: ['wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.primal.net', 'wss://purplepag.es'],
  maxRelays: 60,
  hourly: 30,
};
export interface LogEntry {
  at: number;
  pubkey: string;
  what: string;
  /** The push service's answer; 0 when there was none. */
  status: number;
}

export const now = () => Math.floor(Date.now() / 1000);
const DAY = 86400;
/** Devices per person. The oldest makes way. */
const MOST_DEVICES = 10;
const idOf = (endpoint: string, pubkey: string) => createHash('sha256').update(`${pubkey} ${endpoint}`).digest('hex').slice(0, 24);

type Row = Record<string, string | number>;
const toDevice = (r: Row) => ({ ...r, prefs: JSON.parse(String(r['prefs'])), relays: JSON.parse(String(r['relays'])), dmRelays: JSON.parse(String(r['dmRelays'])) }) as unknown as Device;

export class Store {
  private readonly db: DatabaseSync;
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS devices (
        id TEXT PRIMARY KEY, pubkey TEXT NOT NULL, endpoint TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
        prefs TEXT NOT NULL, relays TEXT NOT NULL, created INTEGER NOT NULL, lastSent INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS devices_pubkey ON devices (pubkey);
      CREATE TABLE IF NOT EXISTS seen (id TEXT PRIMARY KEY, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS log (at INTEGER NOT NULL, pubkey TEXT NOT NULL, what TEXT NOT NULL, status INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS log_at ON log (at);
      CREATE TABLE IF NOT EXISTS primed (relay TEXT NOT NULL, pubkey TEXT NOT NULL, PRIMARY KEY (relay, pubkey));
    `);
    if (!(this.db.prepare('PRAGMA table_info(devices)').all() as Row[]).some((c) => c['name'] === 'dmRelays')) this.db.exec("ALTER TABLE devices ADD COLUMN dmRelays TEXT NOT NULL DEFAULT '[]'");
  }
  close() {
    this.db.close();
  }

  get<T>(key: string): T | undefined {
    const r = this.db.prepare('SELECT value FROM kv WHERE key = ?').get(key) as Row | undefined;
    return r && (JSON.parse(String(r['value'])) as T);
  }
  set(key: string, value: unknown) {
    this.db.prepare('INSERT INTO kv VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value));
  }
  get settings(): Settings {
    return { ...DEFAULTS, ...this.get<Partial<Settings>>('settings') };
  }
  set settings(s: Settings) {
    this.set('settings', s);
  }

  /** True when this device was not there before. */
  addDevice(d: Pick<Device, 'pubkey' | 'endpoint' | 'p256dh' | 'auth' | 'prefs' | 'relays' | 'dmRelays'>): boolean {
    const id = idOf(d.endpoint, d.pubkey);
    const known = !!this.device(id);
    this.db
      .prepare(
        `INSERT INTO devices (id, pubkey, endpoint, p256dh, auth, prefs, relays, created, dmRelays) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, prefs = excluded.prefs, relays = excluded.relays, dmRelays = excluded.dmRelays`,
      )
      .run(id, d.pubkey, d.endpoint, d.p256dh, d.auth, JSON.stringify(d.prefs), JSON.stringify(d.relays), now(), JSON.stringify(d.dmRelays));
    this.db
      .prepare('DELETE FROM devices WHERE pubkey = ? AND id NOT IN (SELECT id FROM devices WHERE pubkey = ? ORDER BY created DESC, rowid DESC LIMIT ?)')
      .run(d.pubkey, d.pubkey, MOST_DEVICES);
    return !known;
  }
  device(id: string): Device | undefined {
    const r = this.db.prepare('SELECT * FROM devices WHERE id = ?').get(id) as Row | undefined;
    return r && toDevice(r);
  }
  find = (endpoint: string, pubkey: string) => this.device(idOf(endpoint, pubkey));
  devices(pubkey?: string): Device[] {
    const rows = pubkey ? this.db.prepare('SELECT * FROM devices WHERE pubkey = ?').all(pubkey) : this.db.prepare('SELECT * FROM devices ORDER BY created DESC').all();
    return (rows as Row[]).map(toDevice);
  }
  removeDevice(id: string) {
    this.db.prepare('DELETE FROM devices WHERE id = ?').run(id);
  }

  /** True the first time only. */
  see(id: string): boolean {
    return Number(this.db.prepare('INSERT OR IGNORE INTO seen VALUES (?, ?)').run(id, now()).changes) > 0;
  }

  /** Whether this relay's old envelopes for this person are known, so that any other is news. */
  isPrimed = (relay: string, pubkey: string) => !!this.db.prepare('SELECT 1 FROM primed WHERE relay = ? AND pubkey = ?').get(relay, pubkey);
  prime(relay: string, people: string[]) {
    for (const p of people) this.db.prepare('INSERT OR IGNORE INTO primed VALUES (?, ?)').run(relay, p);
  }
  /** Whoever is no longer listened for starts anew if they come back. */
  keepPrimed(plan: Map<string, string[]>) {
    for (const r of this.db.prepare('SELECT * FROM primed').all() as Row[]) if (!plan.get(String(r['relay']))?.includes(String(r['pubkey']))) this.db.prepare('DELETE FROM primed WHERE relay = ? AND pubkey = ?').run(r['relay']!, r['pubkey']!);
  }

  record(d: Device, what: string, status: number) {
    this.db.prepare('INSERT INTO log VALUES (?, ?, ?, ?)').run(now(), d.pubkey, what, status);
    if (status >= 200 && status < 300) this.db.prepare('UPDATE devices SET lastSent = ? WHERE id = ?').run(now(), d.id);
  }
  recent(limit = 50): LogEntry[] {
    return (this.db.prepare('SELECT * FROM log ORDER BY at DESC, rowid DESC LIMIT ?').all(limit) as Row[]).map((r) => ({ ...r }) as unknown as LogEntry);
  }
  /** Of the last 24 hours. */
  counts(): { sent: number; failed: number } {
    const r = this.db.prepare('SELECT COALESCE(SUM(status BETWEEN 200 AND 299), 0) sent, COALESCE(SUM(status NOT BETWEEN 200 AND 299), 0) failed FROM log WHERE at > ?').get(now() - DAY) as Row;
    return { sent: Number(r['sent']), failed: Number(r['failed']) };
  }
  tidy() {
    this.db.prepare('DELETE FROM seen WHERE at < ?').run(now() - 4 * DAY);
    this.db.prepare('DELETE FROM log WHERE at < ?').run(now() - 7 * DAY);
  }
}
