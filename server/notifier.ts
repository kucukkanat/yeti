import type { NostrEvent } from 'nostr-tools/pure';
import { isHex64, isMuted, meaning, message, nameOf, NEW_MESSAGE, parentOf, PREF, tagged, type Message } from './meaning.ts';
import { Relays, relayUrl, valid, WRAP_AGE } from './relays.ts';
import { now, type Device, type Store } from './store.ts';

/** Delivers one message to a push service and says what it answered; 0 when it did not. */
export type Send = (d: Device, payload: string) => Promise<number>;

/** How far back to look after a restart or a lost connection. Older news is no longer worth an interruption. */
const LOOK_BACK = 3600;
/** Notes that tag more people than this are spam, or a conversation nobody can follow. */
const MOST_TAGGED = 50;
const KEEP = 2000;
/** Time for a person's app to say that an envelope is only their own copy. */
const HOLD_MS = 5000;
/** Several messages at once are one alert. */
const DM_PAUSE = 20;

/** Listens for everyone who registered and sends what concerns them. */
export class Notifier {
  readonly relays: Relays;
  private people = new Map<string, Device[]>();
  private readonly mutes = new Map<string, NostrEvent>();
  private readonly cache = new Map<string, { at: number; value: Promise<NostrEvent | undefined> }>();
  private readonly sentTo = new Map<string, number[]>();
  private readonly timers: ReturnType<typeof setInterval>[] = [];
  private pending?: ReturnType<typeof setTimeout>;
  /** The last time this was known to be running, before this start. */
  private readonly from: number;
  private readonly started = now();

  private readonly store: Store;
  private readonly send: Send;
  private readonly allowLocal: boolean;
  private readonly holdMs: number;
  private closed = false;
  private readonly lastDm = new Map<string, number>();

  constructor(store: Store, send: Send, allowLocal = false, holdMs = HOLD_MS) {
    this.store = store;
    this.send = send;
    this.allowLocal = allowLocal;
    this.holdMs = holdMs;
    this.from = Math.max(store.get<number>('alive') ?? 0, now() - LOOK_BACK);
    this.relays = new Relays({
      since: () => Math.max(now() - LOOK_BACK, this.from),
      onnote: (e) => void this.take(e).catch(() => undefined),
      onwrap: (e, relay, old) => this.wrap(e, relay, old),
      oncaughtup: (relay, people) => store.prime(relay, people),
    });
    this.timers.push(
      setInterval(() => store.set('alive', now()), 30000),
      setInterval(() => store.tidy(), 3600000),
    );
    store.tidy();
    this.reload();
  }
  get uptime() {
    return now() - this.started;
  }
  close() {
    this.closed = true;
    this.timers.forEach(clearInterval);
    clearTimeout(this.pending);
    this.store.set('alive', now());
    this.relays.close();
  }

  /** After people or settings changed. Several changes in a row are one. */
  changed() {
    clearTimeout(this.pending);
    this.pending = setTimeout(() => this.reload(), 300);
  }
  private reload() {
    const { relays, maxRelays } = this.store.settings;
    this.people = new Map();
    for (const d of this.store.devices()) this.people.set(d.pubkey, [...(this.people.get(d.pubkey) ?? []), d]);
    for (const pk of this.mutes.keys()) if (!this.people.has(pk)) this.mutes.delete(pk);
    const everyone = [...this.people.keys()].sort();
    const plan = new Map(relays.flatMap((u) => relayUrl(u, this.allowLocal) ?? []).map((u) => [u, everyone]));
    const own = new Map<string, Set<string>>();
    for (const [pk, devices] of this.people)
      for (const u of devices.flatMap((d) => d.relays)) if (!plan.has(u)) own.set(u, (own.get(u) ?? new Set()).add(pk));
    // Those that serve the most people first.
    for (const [u, pks] of [...own].sort((a, b) => b[1].size - a[1].size)) if (plan.size < maxRelays) plan.set(u, [...pks].sort());
    const messages = new Map<string, string[]>();
    for (const [pk, devices] of [...this.people].sort((a, b) => (a[0] < b[0] ? -1 : 1)))
      for (const u of new Set(devices.flatMap((d) => (d.prefs.messages ? d.dmRelays : []))))
        if (messages.has(u)) messages.get(u)!.push(pk);
        else if (plan.has(u) || new Set([...plan.keys(), ...messages.keys()]).size < maxRelays) messages.set(u, [pk]);
    this.store.keepPrimed(messages);
    this.relays.watch({ notes: plan, messages });
  }

  private lookup(key: string, filter: Parameters<Relays['latest']>[0], maxAge: number) {
    const kept = this.cache.get(key);
    if (kept && now() - kept.at < maxAge) return kept.value;
    const value = this.relays.latest(filter, this.store.settings.relays.flatMap((u) => relayUrl(u, this.allowLocal) ?? []));
    this.cache.set(key, { at: now(), value });
    void value.then((v) => {
      // Not found is worth another try soon.
      if (!v) this.cache.delete(key);
    });
    if (this.cache.size > KEEP) this.cache.delete(this.cache.keys().next().value!);
    return value;
  }
  profile = (pubkey: string) => this.lookup(`p:${pubkey}`, { kinds: [0], authors: [pubkey] }, 6 * 3600);
  private note = (id: string) => this.lookup(`e:${id}`, { ids: [id] }, 24 * 3600);

  private async take(input: unknown) {
    const e = input as NostrEvent;
    if (!e || !Array.isArray(e.tags) || !e.tags.every((t) => Array.isArray(t)) || typeof e.content !== 'string' || !isHex64(e.id)) return;
    if (e.kind === 10000) {
      const old = this.mutes.get(e.pubkey);
      if (this.people.has(e.pubkey) && (!old || old.created_at < e.created_at) && valid(e)) this.mutes.set(e.pubkey, e);
      return;
    }
    const named = [...new Set(tagged(e, 'p'))];
    const people = named.filter((p) => this.people.has(p) && p !== e.pubkey);
    if (!people.length || named.length > MOST_TAGGED || e.created_at < now() - LOOK_BACK || e.created_at > now() + 600) return;
    // Checked before it counts as seen: a forged copy must not hide the real one.
    if (!valid(e) || !this.store.see(e.id) || this.store.settings.paused) return;
    const parent = e.kind === 1 ? parentOf(e) : undefined;
    const parentAuthor = parent && !parent.author ? (await this.note(parent.id))?.pubkey : undefined;
    for (const me of people) {
      const what = meaning(e, me, parentAuthor);
      if (!what || isMuted(e, this.mutes.get(me))) continue;
      const devices = (this.people.get(me) ?? []).filter((d) => d.prefs[PREF[what]] && d.created <= e.created_at);
      if (!devices.length || !this.room(me)) continue;
      const target = what === 'like' || what === 'repost' ? await this.note(tagged(e, 'e').findLast(isHex64)!) : undefined;
      const m = message(e, what, me, nameOf(await this.profile(e.pubkey)), target);
      await Promise.all(devices.map((d) => this.deliver(d, m, what)));
    }
  }
  private wrap(input: unknown, relay: string, old: boolean) {
    const e = input as NostrEvent;
    if (!e || e.kind !== 1059 || !Array.isArray(e.tags) || !e.tags.every((t) => Array.isArray(t)) || !isHex64(e.id) || !(e.created_at > now() - WRAP_AGE)) return;
    const me = tagged(e, 'p')[0];
    if (!me || !this.people.get(me)?.some((d) => d.prefs.messages) || !valid(e)) return;
    // Marked for this person only: nobody can silence an envelope for someone else.
    const mark = `${me}:${e.id}`;
    // There before anyone listened. After a lost connection, what is old may still be news.
    if (old && !this.store.isPrimed(relay, me)) return void this.store.see(mark);
    setTimeout(() => {
      if (this.closed || !this.store.see(mark) || this.store.settings.paused) return;
      if ((this.lastDm.get(me) ?? 0) > now() - DM_PAUSE || !this.room(`messages:${me}`)) return;
      this.lastDm.set(me, now());
      for (const d of this.people.get(me) ?? []) if (d.prefs.messages) void this.deliver(d, NEW_MESSAGE, 'private message').catch(() => undefined);
    }, this.holdMs);
  }
  /** Envelopes a person sent to themselves. */
  quiet(pubkey: string, ids: string[]) {
    for (const id of ids) this.store.see(`${pubkey}:${id}`);
  }
  private room(me: string): boolean {
    const recent = (this.sentTo.get(me) ?? []).filter((t) => t > now() - 3600);
    const ok = recent.length < this.store.settings.hourly;
    if (ok) recent.push(now());
    this.sentTo.set(me, recent);
    return ok;
  }

  async deliver(d: Device, m: Message, what: string): Promise<number> {
    const status = await this.send(d, JSON.stringify(m)).catch(() => 0);
    this.store.record(d, what, status);
    // The browser or the person has ended this subscription.
    if (status === 404 || status === 410) {
      this.store.removeDevice(d.id);
      this.changed();
    }
    return status;
  }
  /** To every device, a few at a time. */
  async broadcast(m: Message): Promise<{ sent: number; failed: number }> {
    const seen = new Set<string>();
    // A device with two accounts hears it once.
    const queue = this.store.devices().filter((d) => !seen.has(d.endpoint) && seen.add(d.endpoint));
    const out = { sent: 0, failed: 0 };
    const work = async () => {
      for (let d = queue.pop(); d; d = queue.pop()) {
        const s = await this.deliver(d, m, 'announcement');
        out[s >= 200 && s < 300 ? 'sent' : 'failed']++;
      }
    };
    await Promise.all(Array.from({ length: 10 }, work));
    return out;
  }
}
