import { createStore } from '../lib/store.ts';
import { nowSeconds } from '../lib/time.ts';
import type { NostrClient } from './client.ts';
import { parseEntity } from './entities.ts';
import { replyTags } from './threads.ts';
import type { EventTemplate, NostrEvent } from './types.ts';
import { isHex64, isReplaceable, Kind, tagValues } from './types.ts';

export interface NoteDraft {
  content: string;
  replyTo?: NostrEvent;
  quote?: NostrEvent;
  /** NIP-92 imeta tags for attached media; the URL must also be in the content. */
  imeta?: string[][];
}
export type ProfileFields = Partial<Record<'name' | 'display_name' | 'about' | 'picture' | 'banner' | 'nip05' | 'website', string>>;

/**
 * Everything a person can do. Each action changes the UI at once, signs, stores, then hands the event
 * to the publish queue. Promises reject only when signing or a safety check fails, with a message fit to show.
 */
export class Actions {
  /** Wanted state of toggles that are not signed yet: `like:<id>`, `repost:<id>`, `follow:<pubkey>`, `mute:<pubkey>`. */
  readonly overlay = createStore<Readonly<Record<string, boolean>>>({});
  /** Bumps when the set of muted people changes. */
  readonly muteVersion = createStore(0);
  private muted = new Set<string>();
  private locks = new Map<number, Promise<unknown>>();
  private checkedAt = new Map<string, number>();
  private contactsCache = new WeakMap<NostrEvent, string[]>();

  constructor(private readonly client: NostrClient) {
    let off: (() => void) | undefined;
    const follow = () => {
      off?.();
      const me = client.session.pubkey;
      off = me ? client.watchReplaceable(Kind.Mutes, me, () => this.computeMutes()) : undefined;
      this.computeMutes();
    };
    client.session.state.subscribe(follow);
    this.overlay.subscribe(() => this.computeMutes());
    follow();
  }

  private set(key: string, value: boolean | undefined) {
    this.overlay.set((o) => {
      const next = { ...o };
      if (value === undefined) delete next[key];
      else next[key] = value;
      return next;
    });
  }

  /** Sign, show locally, queue for relays. */
  async publish(t: Omit<EventTemplate, 'created_at'> & { created_at?: number }, opts: { relays?: string[] } = {}): Promise<NostrEvent> {
    const signer = await this.client.session.signer();
    let created_at = t.created_at ?? nowSeconds();
    if (isReplaceable(t.kind)) {
      // Two edits in one second must still have an order.
      const prev = this.client.store.replaceable(t.kind, signer.pubkey);
      if (prev && prev.created_at >= created_at) created_at = prev.created_at + 1;
    }
    const event = await signer.signEvent({ kind: t.kind, created_at, tags: t.tags, content: t.content });
    this.client.local.add(event.id);
    this.client.store.add(event);
    this.client.store.flush();
    const relays = opts.relays ?? this.client.router.publishTargets(event);
    await this.client.queue.enqueue(event, relays);
    return event;
  }
  /** For events that are not ours to show, such as gift wraps. */
  send = (event: NostrEvent, relays = this.client.router.publishTargets(event)) => this.client.queue.enqueue(event, relays);

  post({ content, replyTo, quote, imeta = [] }: NoteDraft): Promise<NostrEvent> {
    const tags: string[][] = [];
    const hint = (id: string) => this.client.store.seenOn(id)[0];
    if (replyTo) tags.push(...replyTags(replyTo, hint));
    if (quote) tags.push(['q', quote.id, hint(quote.id) ?? '', quote.pubkey]);
    const people = new Set(tagValues({ tags }, 'p'));
    if (quote) people.add(quote.pubkey);
    for (const m of content.matchAll(/nostr:(?:npub|nprofile)1[02-9ac-hj-np-z]+/gi)) {
      const e = parseEntity(m[0]);
      if (e?.type === 'profile') people.add(e.pubkey);
    }
    const fixed = new Set(tagValues({ tags }, 'p'));
    for (const p of people) if (!fixed.has(p)) tags.push(['p', p]);
    for (const m of content.matchAll(/(?:^|[^\p{L}\p{N}_/&])#([\p{L}\p{N}_]+)/gu)) {
      const t = m[1]!.toLowerCase();
      if (!/^\d+$/.test(t) && !tags.some((x) => x[0] === 't' && x[1] === t)) tags.push(['t', t]);
    }
    tags.push(...imeta);
    return this.publish({ kind: Kind.Note, content: content.trim(), tags });
  }

  private mine = (kinds: number[], id: string) => {
    const me = this.client.session.pubkey;
    return me ? this.client.store.query({ kinds, authors: [me], '#e': [id] }) : [];
  };

  /** Toggles a wanted state and settles to whatever the person tapped last. */
  private busy = new Set<string>();
  private async toggle(key: string, on: boolean, apply: (on: boolean) => Promise<unknown>) {
    this.set(key, on);
    if (this.busy.has(key)) return;
    this.busy.add(key);
    try {
      for (let want = on; ; want = this.overlay.get()[key]!) {
        await apply(want);
        if (this.overlay.get()[key] === want) break;
      }
    } finally {
      this.busy.delete(key);
      this.set(key, undefined);
    }
  }

  setLiked(note: NostrEvent, on: boolean): Promise<void> {
    return this.toggle(`like:${note.id}`, on, async (want) => {
      const existing = this.mine([Kind.Reaction], note.id);
      if (want && !existing.length)
        await this.publish({ kind: Kind.Reaction, content: '+', tags: [['e', note.id, this.client.store.seenOn(note.id)[0] ?? '', note.pubkey], ['p', note.pubkey], ['k', String(note.kind)]] });
      if (!want && existing.length) await this.remove(existing);
    });
  }
  setReposted(note: NostrEvent, on: boolean): Promise<void> {
    return this.toggle(`repost:${note.id}`, on, async (want) => {
      const existing = this.mine([Kind.Repost, Kind.GenericRepost], note.id);
      if (want && !existing.length)
        await this.publish({ kind: Kind.Repost, content: JSON.stringify(note), tags: [['e', note.id, this.client.store.seenOn(note.id)[0] ?? '', note.pubkey], ['p', note.pubkey]] });
      if (!want && existing.length) await this.remove(existing);
    });
  }
  /** Ask relays to delete the person's own events (NIP-09). */
  remove(events: NostrEvent[]): Promise<NostrEvent> {
    const kinds = [...new Set(events.map((e) => String(e.kind)))];
    return this.publish({ kind: Kind.Delete, content: '', tags: [...events.map((e) => ['e', e.id]), ...kinds.map((k) => ['k', k])] });
  }

  contactsOf(pubkey: string): string[] {
    const e = this.client.store.replaceable(Kind.Contacts, pubkey);
    if (!e) return [];
    let c = this.contactsCache.get(e);
    if (!c) this.contactsCache.set(e, (c = [...new Set(tagValues(e, 'p').filter(isHex64))]));
    return c;
  }
  isFollowing(pubkey: string): boolean {
    const o = this.overlay.get()[`follow:${pubkey}`];
    const me = this.client.session.pubkey;
    return o ?? (!!me && this.contactsOf(me).includes(pubkey));
  }
  isMuted = (pubkey: string) => this.muted.has(pubkey);

  private computeMutes() {
    const me = this.client.session.pubkey;
    const e = me ? this.client.store.replaceable(Kind.Mutes, me) : undefined;
    const next = new Set(e ? tagValues(e, 'p') : []);
    for (const [k, v] of Object.entries(this.overlay.get())) {
      if (!k.startsWith('mute:')) continue;
      if (v) next.add(k.slice(5));
      else next.delete(k.slice(5));
    }
    if (next.size === this.muted.size && [...next].every((p) => this.muted.has(p))) return;
    this.muted = next;
    this.muteVersion.set((v) => v + 1);
  }

  follow(pubkeys: string[]): Promise<void> {
    return this.editPeople(Kind.Contacts, 'follow', pubkeys, true);
  }
  unfollow(pubkeys: string[]): Promise<void> {
    return this.editPeople(Kind.Contacts, 'follow', pubkeys, false);
  }
  setMuted(pubkey: string, on: boolean): Promise<void> {
    return this.editPeople(Kind.Mutes, 'mute', [pubkey], on);
  }
  private async editPeople(kind: number, prefix: string, pubkeys: string[], on: boolean) {
    const me = this.client.session.pubkey;
    const people = pubkeys.filter((p) => p !== me);
    if (!people.length) return;
    people.forEach((p) => this.set(`${prefix}:${p}`, on));
    try {
      await this.editList(kind, (tags) => {
        const have = new Set(tags.filter((t) => t[0] === 'p').map((t) => t[1]));
        if (on) return [...tags, ...people.filter((p) => !have.has(p)).map((p) => ['p', p])];
        return tags.filter((t) => t[0] !== 'p' || !people.includes(t[1]!));
      });
    } finally {
      people.forEach((p) => this.set(`${prefix}:${p}`, undefined));
    }
  }

  /**
   * Changes one of the person's replaceable lists. Lists are published whole, so an edit based on an
   * old copy would erase what other apps added: this insists on seeing the current version first.
   * Edits to the same list run one after another.
   */
  editList(kind: number, change: (tags: string[][]) => string[][], content?: string): Promise<NostrEvent | null> {
    const previous = this.locks.get(kind) ?? Promise.resolve();
    const run = previous
      .catch(() => undefined)
      .then(async () => {
        const current = await this.latest(kind);
        const tags = change(current?.tags.map((t) => [...t]) ?? []);
        if (current && JSON.stringify(tags) === JSON.stringify(current.tags) && (content === undefined || content === current.content)) return null;
        return this.publish({ kind, tags, content: content ?? current?.content ?? '' });
      });
    this.locks.set(kind, run);
    return run;
  }
  /** The current version of one of the person's own replaceable events, confirmed with at least one relay. */
  async latest(kind: number): Promise<NostrEvent | undefined> {
    const { session, router, store } = this.client;
    const me = session.pubkey;
    if (!me) throw new Error('Sign in to do this.');
    const key = `${me}:${kind}`;
    const recent = Date.now() - (this.checkedAt.get(key) ?? 0) < 10 * 60000;
    if (!session.account?.fresh && !recent) {
      const relays = [...new Set([...(router.writeRelays(me) ?? []).slice(0, 4), ...router.indexers, ...router.defaults])];
      const r = await this.client.fetch([{ kinds: [kind], authors: [me] }], { relays });
      if (!r.answered.length) throw new Error('You seem to be offline. Try again when you have a connection.');
      this.checkedAt.set(key, Date.now());
    }
    return store.replaceable(kind, me);
  }

  /** Merges into the existing profile so fields other apps wrote survive. Pass '' to clear a field. */
  async updateProfile(fields: ProfileFields): Promise<NostrEvent> {
    const current = await this.latest(Kind.Profile);
    let base: Record<string, unknown> = {};
    try {
      base = (JSON.parse(current?.content ?? '{}') ?? {}) as Record<string, unknown>;
    } catch {
      // Replace an unreadable profile.
    }
    const next = { ...base, ...fields };
    for (const [k, v] of Object.entries(next)) if (v === '') delete next[k as keyof typeof next];
    return this.publish({ kind: Kind.Profile, content: JSON.stringify(next), tags: current?.tags ?? [] });
  }
  setRelays(list: { url: string; read: boolean; write: boolean }[]): Promise<NostrEvent | null> {
    const tags = list.filter((r) => r.read || r.write).map((r) => ['r', r.url, ...(r.read && r.write ? [] : [r.read ? 'read' : 'write'])]);
    return this.editList(Kind.RelayList, (old) => [...old.filter((t) => t[0] !== 'r'), ...tags]);
  }
  /** Where private messages to this person should be delivered (kind 10050). */
  setDmRelays(urls: string[]): Promise<NostrEvent | null> {
    return this.editList(Kind.DmRelays, (old) => [...old.filter((t) => t[0] !== 'relay'), ...urls.map((u) => ['relay', u])]);
  }

  /** New accounts announce where they can be found. Existing lists are left alone. */
  async announceNewAccount(): Promise<void> {
    const { router } = this.client;
    await this.setRelays(router.defaults.map((url) => ({ url, read: true, write: true })));
    await this.setDmRelays(router.defaults.slice(0, 2));
  }
}
