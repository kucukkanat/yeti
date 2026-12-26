import { createStore } from '@/lib/store';
import { nowSeconds } from '@/lib/time';
import type { NostrClient } from '@/nostr/client';
import { crypt } from '@/nostr/crypto';
import { unwrapMessages, wrapMessage } from '@/nostr/giftwrap';
import { quietOwnCopy } from '@/nostr/push';
import { sealedStorage } from '@/nostr/sealed-storage';
import { Kind, sameEvent, tagValue, type Filter, type NostrEvent, type Rumor } from '@/nostr/types';
import { conversationKey, FILE, mergeMessages, rumorId, TEXT, tooLong, type Conversation, type Marks, type Message, type Sent } from './model';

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
  /** Per relay: history still being collected. Everything from `until` to `from` is here; older than `until` is not. */
  open?: Record<string, { from: number; until: number }>;
  marks: Record<string, Marks>;
}
/** Null relays with sure: false means we could not find out, for example offline. */
interface Address {
  relays: string[] | null;
  sure: boolean;
}

/** Envelope times are blurred by up to two days, and an envelope may have waited on the sender's phone for days before it left. */
const BLUR = 14 * 86400;
const PAGE = 500;
/** No relay in use answers with fewer when it has more. */
const FEWEST_PER_ANSWER = 100;
/** Senders move the time on an envelope back by up to two days. */
const SCRAMBLE = 3 * 86400;
/** An envelope that waited longer than this is replaced by one with a new date. */
const STALE = 3 * 3600;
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
  private readonly retryMs: number;
  private readonly pauseMs: number;
  /** After this many a pause, so that a long history or a pile of junk does not crowd out everything else. */
  private readonly pages: number;
  private stopped = false;
  private offs: (() => void)[] = [];
  private closeLive?: () => void;
  private liveKey = '';
  private saved: SavedState = { baseline: 0, cursors: {}, marks: {} };

  /** Genuine envelopes that were opened or are being opened. A forgery never gets in here: it would keep the real one out. */
  private known = new Set<string>();
  /** Opened, but not stored with a message: junk, other kinds, deleted conversations. */
  private seen = new Set<string>();
  private queue: NostrEvent[] = [];
  private queued = new Set<string>();
  private opening?: Promise<void>;

  private dirty = new Set<string>();
  private gone = new Set<string>();
  private saveTimer?: ReturnType<typeof setTimeout>;
  private saving: Promise<void> = Promise.resolve();

  /** Envelope id to the message it carries, while delivery is being followed. */
  private tracked = new Map<string, { key: string; id: string; person: string }>();
  private stuck = new Map<string, string>();
  private stuckTimer?: ReturnType<typeof setTimeout>;
  private sending: Promise<void> = Promise.resolve();
  private lastSent = 0;

  constructor(
    private readonly client: NostrClient,
    readonly me: string,
    { retryMs = 20000, pauseMs = 2500, pages = 10 } = {},
  ) {
    this.retryMs = retryMs;
    this.pauseMs = pauseMs;
    this.pages = pages;
  }

  async start(): Promise<void> {
    await this.restore();
    if (this.stopped) return;
    this.offs.push(this.client.queue.deliveries.subscribe(() => this.follow()));
    this.offs.push(this.client.watchReplaceable(Kind.DmRelays, this.me, () => this.connect()));
    this.offs.push(this.client.watchReplaceable(Kind.RelayList, this.me, () => this.connect()));
    if (typeof window !== 'undefined') {
      const back = () => {
        if (document.visibilityState === 'hidden') return;
        this.repack();
        this.unstick();
      };
      window.addEventListener('online', back);
      document.addEventListener('visibilitychange', back);
      this.offs.push(() => {
        window.removeEventListener('online', back);
        document.removeEventListener('visibilitychange', back);
      });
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
    /** When each relay last finished answering, and what it sent since. */
    const heard = new Map<string, number>();
    const again = new Map<string, { count: number; oldest: number }>();
    const requests = relays.map((url) => ({ url, filters: [this.filter(url)] }));
    const sub = this.client.pool.subscribe(requests, {
      onevent: (e, url) => {
        const p = pages.get(url) ?? { count: 0, oldest: Infinity };
        pages.set(url, { count: p.count + 1, oldest: Math.min(p.oldest, e.created_at) });
        const q = again.get(url) ?? { count: 0, oldest: Infinity };
        again.set(url, { count: q.count + 1, oldest: Math.min(q.oldest, e.created_at) });
        this.receive(e);
      },
      oneose: (url, answered) => {
        if (!answered) return;
        heard.set(url, nowSeconds());
        again.delete(url);
        void this.collectOlder(url, pages.get(url), startedAt);
      },
      onagain: (url) => {
        const last = heard.get(url);
        const replay = again.get(url);
        heard.set(url, nowSeconds());
        again.delete(url);
        if (last === undefined) void this.collectOlder(url, pages.get(url), startedAt);
        // Relays cap one answer, and envelopes carry a scrambled time: what is new can lie below the cut.
        else if (replay && replay.count >= FEWEST_PER_ANSWER) void this.catchUp(url, last - SCRAMBLE, replay.oldest);
      },
      ondone: () => void Promise.resolve(this.opening).then(() => this.state.set((s) => ({ ...s, synced: true }))),
    });
    this.closeLive = () => sub.close();
  }
  private filter(url: string): Filter {
    // While history is unfinished, what came after its start is covered from there.
    const cursor = this.saved.open?.[url]?.from ?? this.saved.cursors[url];
    return { kinds: [Kind.GiftWrap], '#p': [this.me], limit: PAGE, ...(cursor ? { since: cursor - BLUR } : {}) };
  }

  private async catchUp(url: string, since: number, until: number) {
    while (!this.stopped && until >= since) {
      const p = await this.page(url, { kinds: [Kind.GiftWrap], '#p': [this.me], limit: PAGE, since, until });
      if (!p?.count) return;
      until = p.oldest < until ? p.oldest : until - 1;
    }
  }

  /** One page of envelopes up to a moment. Null when the relay did not answer. */
  private async page(url: string, filter: Filter): Promise<{ count: number; oldest: number; fresh: number } | null> {
    const p = { count: 0, oldest: filter.until!, fresh: 0 };
    let ok = false;
    await new Promise<void>((resolve) => {
      const sub = this.client.pool.subscribe([{ url, filters: [filter] }], {
        onevent: (e) => {
          if (!this.known.has(e.id) && !this.queued.has(e.id)) p.fresh++;
          p.count++;
          p.oldest = Math.min(p.oldest, e.created_at);
          this.receive(e);
        },
        oneose: (_u, a) => (ok = a),
        ondone: () => {
          queueMicrotask(() => sub.close());
          resolve();
        },
      });
    });
    return ok ? p : null;
  }
  /** Resolves true when everything received so far is opened. If not, it must be asked for again next time. */
  private async opened() {
    while (this.opening) await this.opening;
    return !this.stopped && !this.queue.length;
  }

  /**
   * Walks back page by page until the relay has nothing older, then remembers that it is up to date. Anyone can
   * fill an inbox with junk, so there is no point at which it gives up: it pauses, notes how far it got, and goes on.
   */
  private async collectOlder(url: string, first: { count: number; oldest: number } | undefined, startedAt: number) {
    const walk = async (filter: Filter, from: number, until: number): Promise<boolean> => {
      for (let i = 1; ; i++) {
        const p = await this.page(url, { ...filter, until });
        if (this.stopped || !p) return false;
        if (!p.count) return true;
        // A full page within one second cannot be paged by time; step over it.
        until = p.oldest < until || p.fresh ? p.oldest : until - 1;
        if (i % this.pages) continue;
        if (!(await this.opened())) return false;
        this.saved.open = { ...this.saved.open, [url]: { from, until } };
        this.save();
        await new Promise((r) => setTimeout(r, this.pauseMs));
        if (this.stopped) return false;
      }
    };
    const before = this.saved.open?.[url];
    const { since: _since, ...all } = this.filter(url);
    const old = this.saved.cursors[url];
    const whole: Filter = { ...all, ...(old ? { since: old - BLUR } : {}) };
    // What is new since last time. If that alone is a lot, the unfinished part below it is simply walked again.
    if (first?.count && !(await walk(before ? this.filter(url) : whole, startedAt, first.oldest))) return;
    if (before && !(await walk(whole, startedAt, before.until))) return;
    if (!(await this.opened())) return;
    this.saved.cursors[url] = startedAt;
    if (this.saved.open) delete this.saved.open[url];
    this.save();
  }

  private receive(e: NostrEvent) {
    if (this.stopped || this.known.has(e.id) || (this.queued.has(e.id) && this.queue.some((q) => sameEvent(q, e)))) return;
    const expires = Number(tagValue(e, 'expiration'));
    if (expires && expires < nowSeconds()) return;
    this.queue.push(e);
    this.queued.add(e.id);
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
      let good: NostrEvent[];
      let rumors: (Rumor | null)[];
      let lasting: boolean;
      try {
        const signer = await this.signer();
        const genuine = await crypt.verify(batch);
        good = batch.filter((e, i) => genuine[i] && !this.known.has(e.id));
        rumors = await unwrapMessages(signer, good);
        // Extensions and remote signers also answer "no" when the person was asked and declined.
        lasting = signer.kind === 'local';
      } catch (e) {
        if (!this.stopped) this.state.set((s) => ({ ...s, opening: this.queue.length, problem: e instanceof Error ? e.message : 'Messages could not be opened.' }));
        return;
      }
      if (this.stopped) return;
      const taken = new Set(batch);
      this.queue = this.queue.filter((e) => !taken.has(e));
      for (const e of batch) this.queued.delete(e.id);
      // Forgeries leave no trace, so the genuine envelope can still come from somewhere else.
      for (const e of good) this.known.add(e.id);
      this.accept(good, rumors, lasting);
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
    if (content) await this.write(key, TEXT, content);
  }
  /** A file that is already stored, encrypted, at this address. The tags say how to open it. */
  sendFile = (key: string, url: string, tags: string[][]): Promise<void> => this.write(key, FILE, url, tags);
  private async write(key: string, kind: number, content: string, more: string[][] = []): Promise<void> {
    if (tooLong(content)) throw new Error('That message is too long. Split it in two.');
    // Times only count seconds. Always later than what is on screen, so an answer never sorts above the question
    // and the same word twice stays two messages.
    const above = this.state.get().conversations.get(key)?.messages.at(-1)?.at ?? 0;
    const ts = (this.lastSent = Math.max(nowSeconds(), this.lastSent + 1, above + 1));
    const base = { pubkey: this.me, created_at: ts, kind, tags: [...key.split(',').map((p) => ['p', p]), ...more], content };
    const m: Message = { id: await rumorId(base), from: this.me, at: ts, ts, kind, content, tags: base.tags, state: 'sending' };
    this.patch(key, (c) => ({ ...c, messages: mergeMessages(c.messages, [m]) }));
    this.mark(key, { accepted: true, readAt: ts });
    this.save(key);
    this.deliver(key, m.id);
  }
  /** Tries again for everyone who does not have it yet. */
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

  private updateTo(key: string, id: string, change: Record<string, Sent>) {
    const m = this.find(key, id);
    if (!m) return;
    const to = { ...m.to, ...change };
    const states = Object.values(to).map((t) => t.state);
    // Sent as soon as it has reached someone; who is left out is shown next to it.
    const state = states.includes('sending') ? 'sending' : states.includes('sent') ? 'sent' : 'failed';
    this.update(key, id, { to, state });
  }

  /** One at a time, so messages leave in the order they were written. People who already have it are skipped. */
  private deliver(key: string, id: string) {
    this.sending = this.sending.then(async () => {
      const m = this.find(key, id);
      if (!m || m.state !== 'sending' || this.stopped) return;
      const all = key.split(',');
      const people = all.filter((p) => p !== this.me && m.to?.[p]?.state !== 'sent');
      try {
        const found = await Promise.all(people.map(async (p) => ({ p, ...(await this.address(p)) })));
        if (found.some((f) => !f.relays && !f.sure)) return this.wait(key, id);
        const reachable = found.filter((f) => f.relays).map((f) => f.p);
        const closed = Object.fromEntries(found.filter((f) => !f.relays).map((f): [string, Sent] => [f.p, { state: 'closed' }]));
        if (people.length && !reachable.length) return this.updateTo(key, id, closed);
        const { wraps } = await wrapMessage(await this.signer(), { kind: m.kind, content: m.content, tags: m.tags, created_at: m.ts }, reachable);
        const toSelf = wraps.find((w) => w.recipient === this.me)!.event;
        const follow = reachable.length ? wraps.filter((w) => w.recipient !== this.me) : [{ recipient: this.me, event: toSelf }];
        for (const w of follow) this.tracked.set(w.event.id, { key, id, person: w.recipient });
        this.known.add(toSelf.id);
        void quietOwnCopy(this.client, this.me, toSelf.id).catch(() => undefined);
        this.update(key, id, { wrap: toSelf.id, packed: nowSeconds() });
        this.updateTo(key, id, { ...closed, ...Object.fromEntries(follow.map((w): [string, Sent] => [w.recipient, { state: 'sending', wrap: w.event.id }])) });
        const mine = this.liveKey.split(',');
        for (const w of wraps) {
          const relays = w.recipient === this.me ? mine : this.client.router.dmInbox(w.recipient)!;
          await this.client.actions.send(w.event, relays);
        }
        this.follow();
      } catch {
        this.updateTo(key, id, Object.fromEntries((people.length ? people : [this.me]).map((p): [string, Sent] => [p, { state: 'failed' }])));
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
    for (const [wrap, t] of [...this.tracked]) {
      const state = d[wrap] ?? 'sending';
      if (state === 'sending') continue;
      this.tracked.delete(wrap);
      this.updateTo(t.key, t.id, { [t.person]: { state, wrap } });
    }
  }
  /** Envelopes that waited for a connection for hours carry an old date, and the other side may no longer look that far back. */
  private repack() {
    for (const c of this.state.get().conversations.values()) for (const m of c.messages) if (m.state === 'sending' && isStale(m)) void this.replace(c.key, m);
  }
  private async replace(key: string, m: Message) {
    let left = false;
    for (const [person, t] of Object.entries(m.to ?? {})) {
      if (t.state !== 'sending' || !t.wrap) continue;
      if (!(await this.client.queue.cancel(t.wrap))) continue;
      this.tracked.delete(t.wrap);
      this.updateTo(key, m.id, { [person]: { state: 'sending' } });
      left = true;
    }
    // The message keeps its id, so the other side shows it once whatever happens.
    if (left) this.deliver(key, m.id);
  }
  /** Picks up messages that were still on their way when the app closed. */
  private async resume() {
    const jobs = new Map((await this.client.db.jobs()).map((j) => [j.id, j]));
    for (const c of this.state.get().conversations.values())
      for (const m of c.messages) {
        if (m.state !== 'sending') continue;
        const open = Object.entries(m.to ?? {}).filter(([, t]) => t.state === 'sending');
        const queued = open.length > 0 && open.every(([, t]) => t.wrap && jobs.has(t.wrap));
        if (queued) for (const [person, t] of open) this.tracked.set(t.wrap!, { key: c.key, id: m.id, person });
        if (!queued) this.deliver(c.key, m.id);
        else if (isStale(m)) await this.replace(c.key, m);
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

const isStale = (m: Message) => !!m.packed && nowSeconds() - m.packed > STALE;

const mergeMarks = (a: Marks = {}, b: Marks = {}): Marks => {
  const readAt = Math.max(a.readAt ?? 0, b.readAt ?? 0);
  const clearedAt = Math.max(a.clearedAt ?? 0, b.clearedAt ?? 0);
  return { ...(readAt ? { readAt } : {}), ...(clearedAt ? { clearedAt } : {}), ...(a.accepted || b.accepted ? { accepted: true } : {}) };
};
export const isFile = (m: Message) => m.kind === FILE;

/** The signed-in person's inbox. Set by the service, read by the screens. */
export const currentInbox = createStore<Inbox | null>(null);
