import { createStore } from '@/lib/store';
import { nowSeconds } from '@/lib/time';
import type { NostrClient } from '@/nostr/client';
import { crypt } from '@/nostr/crypto';
import { unwrapMessages, wrapMessage } from '@/nostr/giftwrap';
import { sealedStorage } from '@/nostr/sealed-storage';
import { Kind, tagValue, type Filter, type NostrEvent, type Rumor } from '@/nostr/types';
import { conversationKey, FILE, mergeMessages, rumorId, TEXT, tooLong, type Conversation, type Marks, type Message } from './model';

export interface InboxState {
  /** Messages saved on this device are in memory. */
  loaded: boolean;
  /** The first look at the relays is over, whether or not they answered. */
  synced: boolean;
  /** Envelopes still to open. */
  opening: number;
  /** Set when the signer refused or is unreachable. */
  problem: string | null;
  /** Messages older than this start out as read. */
  baseline: number;
  conversations: ReadonlyMap<string, Conversation>;
}
interface SavedState {
  baseline: number;
  /** Per relay: when everything up to that moment had been collected. */
  cursors: Record<string, number>;
  marks: Record<string, Marks>;
}
/** Null relays with sure: false means we could not find out, for example offline. */
interface Address {
  relays: string[] | null;
  sure: boolean;
}

/** Envelope times are blurred by up to two days; the rest is margin for wrong clocks. */
const BLUR = 3 * 86400;
const PAGE = 500;
const MAX_PAGES = 10;
/** Small, so checking the feed's signatures gets its turn in the same worker. */
const CHUNK = 10;
const SEEN_MAX = 8000;
/** A reply written just after a conversation was deleted may carry an earlier time if the other clock is slow. */
const CLOCKS = 3600;
/** Fast clocks and quick exchanges run slightly ahead. Anything further in the future is pulled back. */
const SKEW = 60;
const CONV = 'dm:c:';
// The end marker keeps one person's key from being a prefix of a group's.
const convKey = (key: string) => `${CONV}${key};`;

/**
 * Private messages of one account (NIP-17). Collects envelopes, opens them in the crypto worker, and keeps
 * the text only in encrypted storage. Everything the screens show is in `state`.
 */
export class Inbox {
  readonly state = createStore<InboxState>({ loaded: false, synced: false, opening: 0, problem: null, baseline: 0, conversations: new Map() });
  private stopped = false;
  private offs: (() => void)[] = [];
  private closeLive?: () => void;
  private liveKey = '';
  private saved: SavedState = { baseline: 0, cursors: {}, marks: {} };

  /** Envelopes opened, queued or known to be junk. */
  private known = new Set<string>();
  /** Opened, but not stored with a message: junk, other kinds, deleted conversations. */
  private seen = new Set<string>();
  private queue: NostrEvent[] = [];
  private opening?: Promise<void>;

  private dirty = new Set<string>();
  private gone = new Set<string>();
  private saveTimer?: ReturnType<typeof setTimeout>;
  private saving: Promise<void> = Promise.resolve();

  /** Envelope id to the message it carries, while delivery is being followed. */
  private tracked = new Map<string, { key: string; id: string }>();
  private stuck = new Map<string, string>();
  private stuckTimer?: ReturnType<typeof setTimeout>;
  private sending: Promise<void> = Promise.resolve();
  private lastSent = 0;

  constructor(
    private readonly client: NostrClient,
    readonly me: string,
    private readonly retryMs = 20000,
  ) {}

  async start(): Promise<void> {
    await this.restore();
    if (this.stopped) return;
    this.offs.push(this.client.queue.deliveries.subscribe(() => this.follow()));
    this.offs.push(this.client.watchReplaceable(Kind.DmRelays, this.me, () => this.connect()));
    this.offs.push(this.client.watchReplaceable(Kind.RelayList, this.me, () => this.connect()));
    if (typeof window !== 'undefined') {
      const online = () => this.unstick();
      window.addEventListener('online', online);
      this.offs.push(() => window.removeEventListener('online', online));
    }
    this.connect();
    await this.resume();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.closeLive?.();
    this.offs.forEach((f) => f());
    clearTimeout(this.saveTimer);
    clearTimeout(this.stuckTimer);
    this.queue = [];
    await this.flush();
    // A save may have crossed with signing out. Nothing readable may stay behind.
    if (!this.signedIn()) await sealedStorage.remove(this.me, 'dm:').catch(() => undefined);
  }
  private signedIn = () => this.client.session.state.get().accounts.some((a) => a.pubkey === this.me);

  // Storage

  private async restore() {
    const [rows, saved, seen] = await Promise.all([
      sealedStorage.list<Message[]>(this.me, CONV).catch(() => []),
      sealedStorage.list<SavedState>(this.me, 'dm:state').catch(() => []),
      sealedStorage.list<string[]>(this.me, 'dm:seen').catch(() => []),
    ]);
    // On a new device only recent messages count as unread, not years of history.
    this.saved = saved[0]?.value ?? { baseline: nowSeconds() - 7 * 86400, cursors: {}, marks: {} };
    this.seen = new Set(seen[0]?.value ?? []);
    this.known = new Set(this.seen);
    const conversations = new Map<string, Conversation>();
    for (const { key, value } of rows) {
      const k = key.slice(CONV.length, -1);
      for (const m of value) if (m.wrap) this.known.add(m.wrap);
      conversations.set(k, { key: k, people: k.split(','), messages: value, ...this.saved.marks[k] });
    }
    this.state.set((s) => ({ ...s, loaded: true, baseline: this.saved.baseline, conversations }));
  }

  private save(key?: string) {
    if (key) this.dirty.add(key);
    if (this.stopped) return;
    this.saveTimer ??= setTimeout(() => void this.flush(), 250);
  }
  /** Resolves when everything so far is on disk. */
  flush(): Promise<void> {
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    const keys = [...this.dirty];
    this.dirty.clear();
    return (this.saving = this.saving.then(async () => {
      if (!this.signedIn()) return;
      for (const key of keys) {
        // Another tab may have saved something this one has not seen.
        const stored = (await sealedStorage.list<Message[]>(this.me, convKey(key)))[0]?.value ?? [];
        const c = this.state.get().conversations.get(key);
        const keep = stored.filter((m) => !this.gone.has(m.id) && m.at > (c?.clearedAt ?? 0));
        const messages = mergeMessages(keep, c?.messages ?? []);
        if (messages.length) await sealedStorage.put(this.me, convKey(key), messages);
        else await sealedStorage.remove(this.me, convKey(key));
      }
      const other = (await sealedStorage.list<SavedState>(this.me, 'dm:state'))[0]?.value;
      if (other) for (const [k, m] of Object.entries(other.marks)) this.saved.marks[k] = mergeMarks(m, this.saved.marks[k]);
      await sealedStorage.put(this.me, 'dm:state', this.saved);
      await sealedStorage.put(this.me, 'dm:seen', [...this.seen].slice(-SEEN_MAX));
    }).catch(() => undefined));
  }

  private patch(key: string, change: (c: Conversation) => Conversation) {
    this.state.set((s) => {
      const old = s.conversations.get(key) ?? { key, people: key.split(','), messages: [], ...this.saved.marks[key] };
      const next = change(old);
      return next === old ? s : { ...s, conversations: new Map(s.conversations).set(key, next) };
    });
  }
  private mark(key: string, marks: Marks) {
    this.saved.marks[key] = mergeMarks(this.saved.marks[key], marks);
    this.patch(key, (c) => ({ ...c, ...this.saved.marks[key] }));
    this.save();
  }

  // Receiving

  private connect() {
    if (this.stopped) return;
    const { router } = this.client;
    const relays = router.dmInbox(this.me) ?? [...new Set([...router.defaults, ...(router.inbox(this.me) ?? []).slice(0, 4)])];
    const key = relays.join();
    if (key === this.liveKey) return;
    this.liveKey = key;
    this.closeLive?.();
    const pages = new Map<string, { count: number; oldest: number }>();
    const startedAt = nowSeconds();
    const requests = relays.map((url) => ({ url, filters: [this.filter(url)] }));
    const sub = this.client.pool.subscribe(requests, {
      onevent: (e, url) => {
        const p = pages.get(url) ?? { count: 0, oldest: Infinity };
        pages.set(url, { count: p.count + 1, oldest: Math.min(p.oldest, e.created_at) });
        this.receive(e);
      },
      oneose: (url, answered) => {
        if (answered) void this.collectOlder(url, pages.get(url), startedAt);
      },
      ondone: () => void Promise.resolve(this.opening).then(() => this.state.set((s) => ({ ...s, synced: true }))),
    });
    this.closeLive = () => sub.close();
  }
  private filter(url: string): Filter {
    const cursor = this.saved.cursors[url];
    return { kinds: [Kind.GiftWrap], '#p': [this.me], limit: PAGE, ...(cursor ? { since: cursor - BLUR } : {}) };
  }

  /** Walks back until a page brings nothing new, then remembers that this relay is up to date. */
  private async collectOlder(url: string, page: { count: number; oldest: number } | undefined, startedAt: number) {
    const got = new Set<string>();
    for (let i = 0; page?.count && i < MAX_PAGES; i++) {
      const until = page.oldest;
      let fresh = 0;
      const next = { count: 0, oldest: until };
      const answered = await new Promise<boolean>((resolve) => {
        let ok = false;
        const sub = this.client.pool.subscribe([{ url, filters: [{ ...this.filter(url), until }] }], {
          onevent: (e) => {
            if (!got.has(e.id) && !this.known.has(e.id)) fresh++;
            got.add(e.id);
            next.count++;
            next.oldest = Math.min(next.oldest, e.created_at);
            this.receive(e);
          },
          oneose: (_u, a) => (ok = a),
          ondone: () => {
            queueMicrotask(() => sub.close());
            resolve(ok);
          },
        });
      });
      if (this.stopped || !answered) return;
      if (!fresh && next.oldest >= until) break;
      page = next;
    }
    await this.opening;
    // Anything the signer has not opened yet must be asked for again next time.
    if (this.stopped || this.queue.length) return;
    this.saved.cursors[url] = startedAt;
    this.save();
  }

  private receive(e: NostrEvent) {
    if (this.stopped || this.known.has(e.id)) return;
    const expires = Number(tagValue(e, 'expiration'));
    if (expires && expires < nowSeconds()) return;
    this.known.add(e.id);
    this.queue.push(e);
    this.open();
  }
  private open() {
    if (this.opening) return;
    this.opening = this.drain().finally(() => {
      this.opening = undefined;
      if (this.queue.length && !this.state.get().problem) this.open();
    });
  }
  private async drain() {
    // Let a burst arrive first, so the newest are opened first.
    await new Promise((r) => setTimeout(r, 20));
    while (this.queue.length && !this.stopped) {
      this.queue.sort((a, b) => b.created_at - a.created_at);
      const batch = this.queue.slice(0, CHUNK);
      let rumors: (Rumor | null)[];
      let lasting: boolean;
      try {
        const signer = await this.signer();
        const genuine = await crypt.verify(batch);
        const good = batch.filter((_, i) => genuine[i]);
        const opened = await unwrapMessages(signer, good);
        rumors = batch.map((e) => opened[good.indexOf(e)] ?? null);
        // Extensions and remote signers also answer "no" when the person was asked and declined.
        lasting = signer.kind === 'local';
      } catch (e) {
        if (!this.stopped) this.state.set((s) => ({ ...s, opening: this.queue.length, problem: e instanceof Error ? e.message : 'Messages could not be opened.' }));
        return;
      }
      if (this.stopped) return;
      const taken = new Set(batch);
      this.queue = this.queue.filter((e) => !taken.has(e));
      this.accept(batch, rumors, lasting);
    }
  }
  /** Signing for a different account after a switch would mix up two people's messages. */
  private async signer() {
    const s = await this.client.session.signer();
    if (s.pubkey !== this.me) throw new Error('Another account is signed in.');
    return s;
  }

  private accept(batch: NostrEvent[], rumors: (Rumor | null)[], lasting: boolean) {
    const now = nowSeconds();
    const byKey = new Map<string, Message[]>();
    batch.forEach((e, i) => {
      const r = rumors[i];
      const key = r && conversationKey(r, this.me);
      const at = r ? Math.min(r.created_at, now + SKEW) : 0;
      if (!r || !key || at <= (this.saved.marks[key]?.clearedAt ?? 0) - CLOCKS || this.gone.has(r.id)) {
        if (r || lasting) this.seen.add(e.id);
        return;
      }
      const m: Message = { id: r.id, from: r.pubkey, at, ts: r.created_at, kind: r.kind, content: r.content, tags: r.tags, wrap: e.id };
      byKey.set(key, [...(byKey.get(key) ?? []), m]);
    });
    this.state.set((s) => {
      const conversations = new Map(s.conversations);
      for (const [key, add] of byKey) {
        const c = conversations.get(key) ?? { key, people: key.split(','), messages: [], ...this.saved.marks[key] };
        // A message that comes back must not move: keep the place it already has.
        const fixed = add.map((m) => ({ ...m, at: c.messages.find((x) => x.id === m.id)?.at ?? m.at }));
        conversations.set(key, { ...c, messages: mergeMessages(c.messages, fixed) });
      }
      return { ...s, conversations, opening: this.queue.length, problem: null };
    });
    for (const key of byKey.keys()) this.save(key);
    this.save();
  }
  /** After the signer said no or was away. */
  tryOpenAgain() {
    this.state.set((s) => ({ ...s, problem: null }));
    this.open();
  }

  // Sending

  /** Where someone receives private messages. Looks further afield when nothing is known yet. */
  async address(pubkey: string): Promise<Address> {
    const { client } = this;
    const { router } = client;
    const kinds = [Kind.DmRelays, Kind.RelayList];
    const known = () => router.dmInbox(pubkey);
    if (known()) return { relays: known(), sure: true };
    await client.loadCached({ kinds, authors: [pubkey] });
    if (known()) return { relays: known(), sure: true };
    const first = await client.fetch([{ kinds, authors: [pubkey] }], { relays: [...new Set([...router.indexers, ...router.defaults])] });
    if (known()) return { relays: known(), sure: true };
    const own = (router.writeRelays(pubkey) ?? []).slice(0, 4);
    const second = own.length ? await client.fetch([{ kinds, authors: [pubkey] }], { relays: own }) : null;
    return { relays: known(), sure: first.answered.length + (second?.answered.length ?? 0) > 0 };
  }

  /** Shows the message at once and delivers it in the background. Rejects only when it cannot be sent at all. */
  async send(key: string, text: string): Promise<void> {
    const content = text.trim();
    if (!content) return;
    if (tooLong(content)) throw new Error('That message is too long. Split it in two.');
    // Times only count seconds. Always later than what is on screen, so an answer never sorts above the question
    // and the same word twice stays two messages.
    const above = this.state.get().conversations.get(key)?.messages.at(-1)?.at ?? 0;
    const ts = (this.lastSent = Math.max(nowSeconds(), this.lastSent + 1, above + 1));
    const base = { pubkey: this.me, created_at: ts, kind: TEXT, tags: key.split(',').map((p) => ['p', p]), content };
    const m: Message = { id: await rumorId(base), from: this.me, at: ts, ts, kind: TEXT, content, tags: base.tags, state: 'sending' };
    this.patch(key, (c) => ({ ...c, messages: mergeMessages(c.messages, [m]) }));
    this.mark(key, { accepted: true, readAt: ts });
    this.save(key);
    this.deliver(key, m.id);
  }
  retry(key: string, id: string) {
    this.update(key, id, { state: 'sending' });
    this.deliver(key, id);
  }
  /** Removes a message from this device. Used for ones that were never delivered. */
  discard(key: string, id: string) {
    this.gone.add(id);
    this.patch(key, (c) => {
      for (const m of c.messages) if (m.id === id && m.wrap) this.seen.add(m.wrap);
      return { ...c, messages: c.messages.filter((m) => m.id !== id) };
    });
    this.save(key);
  }

  private find = (key: string, id: string) => this.state.get().conversations.get(key)?.messages.find((m) => m.id === id);
  private update(key: string, id: string, change: Partial<Message>) {
    if (!this.find(key, id)) return;
    this.patch(key, (c) => ({ ...c, messages: c.messages.map((m) => (m.id === id ? { ...m, ...change } : m)) }));
    this.save(key);
  }

  /** One at a time, so messages leave in the order they were written. */
  private deliver(key: string, id: string) {
    this.sending = this.sending.then(async () => {
      const m = this.find(key, id);
      if (!m || m.state !== 'sending' || this.stopped) return;
      try {
        const people = key.split(',').filter((p) => p !== this.me);
        const found = await Promise.all(people.map(async (p) => ({ p, ...(await this.address(p)) })));
        if (found.some((f) => !f.relays && !f.sure)) return this.wait(key, id);
        const reachable = found.filter((f) => f.relays);
        if (people.length && !reachable.length) return this.update(key, id, { state: 'failed' });
        const { wraps } = await wrapMessage(await this.signer(), { kind: m.kind, content: m.content, tags: m.tags, created_at: m.ts }, reachable.map((f) => f.p));
        const toOthers = wraps.filter((w) => w.recipient !== this.me).map((w) => w.event.id);
        const toSelf = wraps.find((w) => w.recipient === this.me)!.event;
        const out = toOthers.length ? toOthers : [toSelf.id];
        for (const w of out) this.tracked.set(w, { key, id });
        this.known.add(toSelf.id);
        this.update(key, id, { out, wrap: toSelf.id });
        const mine = this.liveKey.split(',');
        for (const w of wraps) {
          const relays = w.recipient === this.me ? mine : this.client.router.dmInbox(w.recipient)!;
          await this.client.actions.send(w.event, relays);
        }
        this.follow();
      } catch {
        this.update(key, id, { state: 'failed' });
      }
    });
  }
  /** Offline before we knew where to deliver. */
  private wait(key: string, id: string) {
    this.stuck.set(id, key);
    clearTimeout(this.stuckTimer);
    this.stuckTimer = setTimeout(() => this.unstick(), this.retryMs);
  }
  private unstick() {
    const all = [...this.stuck];
    this.stuck.clear();
    for (const [id, key] of all) this.deliver(key, id);
  }

  /** Turns the queue's news about envelopes into the state of a message. */
  private follow() {
    const d = this.client.queue.deliveries.get();
    const messages = new Map([...this.tracked.values()].map((t) => [t.id, t.key]));
    for (const [id, key] of messages) {
      const m = this.find(key, id);
      const states = (m?.out ?? []).map((w) => d[w] ?? 'sending');
      if (m && states.includes('sending')) continue;
      for (const [w, t] of this.tracked) if (t.id === id) this.tracked.delete(w);
      if (m) this.update(key, id, { state: states.includes('sent') ? 'sent' : 'failed' });
    }
  }
  /** Picks up messages that were still on their way when the app closed. */
  private async resume() {
    const jobs = new Set((await this.client.db.jobs()).map((j) => j.id));
    for (const c of this.state.get().conversations.values())
      for (const m of c.messages) {
        if (m.state !== 'sending') continue;
        // Sending again is safe: the message keeps its id, so the other side shows it once.
        if (m.out?.length && m.out.every((w) => jobs.has(w))) for (const w of m.out) this.tracked.set(w, { key: c.key, id: m.id });
        else this.deliver(c.key, m.id);
      }
    this.follow();
  }

  // What the owner does with a conversation

  markRead(key: string) {
    const c = this.state.get().conversations.get(key);
    const last = c?.messages.findLast((m) => m.from !== this.me);
    if (c && last && last.at > (c.readAt ?? 0)) this.mark(key, { readAt: last.at });
  }
  acceptRequest = (key: string) => this.mark(key, { accepted: true });
  /** Deletes the conversation from this device. New messages start it again. */
  clear(key: string) {
    const c = this.state.get().conversations.get(key);
    if (!c) return;
    for (const m of c.messages) {
      if (m.wrap) this.seen.add(m.wrap);
      this.gone.add(m.id);
    }
    this.mark(key, { clearedAt: Math.max(c.clearedAt ?? 0, ...c.messages.map((m) => m.at)) });
    this.patch(key, (x) => ({ ...x, messages: [] }));
    this.save(key);
    void this.saveDraft(key, '');
  }

  /** Unfinished text, kept encrypted like everything else here. */
  draft = async (key: string): Promise<string> => (await sealedStorage.list<string>(this.me, `dm:draft:${key};`).catch(() => []))[0]?.value ?? '';
  saveDraft = (key: string, text: string): Promise<unknown> => {
    if (!this.signedIn()) return Promise.resolve();
    const id = `dm:draft:${key};`;
    return (text ? sealedStorage.put(this.me, id, text) : sealedStorage.remove(this.me, id)).catch(() => undefined);
  };
}

const mergeMarks = (a: Marks = {}, b: Marks = {}): Marks => {
  const readAt = Math.max(a.readAt ?? 0, b.readAt ?? 0);
  const clearedAt = Math.max(a.clearedAt ?? 0, b.clearedAt ?? 0);
  return { ...(readAt ? { readAt } : {}), ...(clearedAt ? { clearedAt } : {}), ...(a.accepted || b.accepted ? { accepted: true } : {}) };
};
export const isFile = (m: Message) => m.kind === FILE;

/** The signed-in person's inbox. Set by the service, read by the screens. */
export const currentInbox = createStore<Inbox | null>(null);
