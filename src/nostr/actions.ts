import { createStore } from '../lib/store.ts';
import { nowSeconds } from '../lib/time.ts';
import type { NostrClient } from './client.ts';
import { exclusive } from '../lib/locks.ts';
import { fold, mutedContent, muteRules, PrivateMutes } from './mutes.ts';
import { parseEntity } from './entities.ts';
import { readReaction } from './reactions.ts';
import { replyTags, threadRefs } from './threads.ts';
import type { Signer } from './signers/types.ts';
import type { EventTemplate, NostrEvent } from './types.ts';
import { addressOf, isAddressable, isHex64, isReplaceable, Kind, reactionTarget, tagValue, tagValues } from './types.ts';

export interface NoteDraft {
  content: string;
  replyTo?: NostrEvent;
  quote?: NostrEvent;
  /** NIP-92 imeta tags for attached media; the URL must also be in the content. */
  imeta?: string[][];
  /** Covers the note until a reader chooses to look (NIP-36): the reason, or ''. */
  warning?: string;
  /** Makes it a poll (NIP-88); the content is the question. */
  poll?: PollDraft;
}
export interface PollDraft {
  options: string[];
  multiple: boolean;
  /** Seconds. */
  endsAt: number;
}
export type ReportReason = 'spam' | 'nudity' | 'illegal' | 'impersonation' | 'malware' | 'profanity' | 'other';
/** Something hidden by the mute list. */
export interface MutedEntry {
  type: 'p' | 't' | 'word' | 'e';
  value: string;
  /** Written by another app into the part only the owner can read. It cannot be undone here. */
  secret: boolean;
}
export type ProfileFields = Partial<Record<'name' | 'display_name' | 'about' | 'picture' | 'banner' | 'nip05' | 'website', string>>;

/**
 * Everything a person can do. Each action changes the UI at once, signs, stores, then hands the event
 * to the publish queue. Promises reject only when signing or a safety check fails, with a message fit to show.
 */
export class Actions {
  /** Wanted state of toggles that are not signed yet: `like:<id>`, `repost:<id>`, `follow:<pubkey>`, `mute:<pubkey>`, `save:<id>`, `pin:<id>`. */
  readonly overlay = createStore<Readonly<Record<string, boolean>>>({});
  /** Bumps when what is muted changes: people, words, topics or conversations. */
  readonly muteVersion = createStore(0);
  private muted = new Set<string>();
  private rules = muteRules([]);
  private judged = new WeakMap<NostrEvent, boolean>();
  private readonly privateMutes: PrivateMutes;
  /** One edit at a time per account and kind. */
  private locks = new Map<string, Promise<unknown>>();
  private contactsCache = new WeakMap<NostrEvent, string[]>();

  constructor(private readonly client: NostrClient) {
    this.privateMutes = new PrivateMutes(client, () => this.computeMutes());
    let off: (() => void) | undefined;
    let who = client.session.pubkey;
    const follow = () => {
      off?.();
      const me = client.session.pubkey;
      // What one account was doing means nothing to the next.
      if (me !== who) this.overlay.set({});
      who = me;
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

  /**
   * Who is acting. Ask before the first wait and hand it to publish(): by the time a slow relay or signer
   * has answered, another account may be in use.
   */
  private actor(): { me: string; signer: Promise<Signer> } {
    const me = this.client.session.pubkey;
    if (!me) throw new Error('Sign in to do this.');
    const signer = this.client.session.signer();
    signer.catch(() => undefined);
    return { me, signer };
  }
  private stillActive(me: string) {
    if (this.client.session.pubkey !== me) throw new Error('You switched accounts before this was done, so nothing was changed.');
  }

  /** Sign, show locally, queue for relays. */
  async publish(t: Omit<EventTemplate, 'created_at'> & { created_at?: number }, opts: { relays?: string[]; as?: Signer } = {}): Promise<NostrEvent> {
    const signer = opts.as ?? (await this.actor().signer);
    this.stillActive(signer.pubkey);
    let created_at = t.created_at ?? nowSeconds();
    if (isReplaceable(t.kind)) {
      // Two edits in one second must still have an order.
      const prev = this.client.store.replaceable(t.kind, signer.pubkey);
      if (prev && prev.created_at >= created_at) created_at = prev.created_at + 1;
      if (prev) await this.client.own.keep(prev);
    } else if (isAddressable(t.kind)) {
      const prev = this.client.store.replaceable(t.kind, signer.pubkey, tagValue(t, 'd') ?? '');
      if (prev && prev.created_at >= created_at) created_at = prev.created_at + 1;
    }
    const event = await signer.signEvent({ kind: t.kind, created_at, tags: t.tags, content: t.content });
    // An extension signs for whoever is chosen there.
    if (event.pubkey !== signer.pubkey) throw new Error('Your signer answered for another account, so nothing was changed.');
    this.client.local.add(event.id);
    this.client.store.add(event);
    this.client.store.flush();
    const relays = opts.relays ?? this.client.router.publishTargets(event);
    await this.client.queue.enqueue(event, relays);
    return event;
  }
  /** For events that are not ours to show, such as gift wraps. */
  send = (event: NostrEvent, relays = this.client.router.publishTargets(event)) => this.client.queue.enqueue(event, relays);

  post({ content, replyTo, quote, imeta = [], warning, poll }: NoteDraft): Promise<NostrEvent> {
    const tags: string[][] = [];
    const hint = (id: string) => this.client.store.seenOn(id)[0];
    const named: string[] = [];
    for (const m of content.matchAll(/nostr:(?:npub|nprofile)1[02-9ac-hj-np-z]+/gi)) {
      const e = parseEntity(m[0]);
      if (e?.type === 'profile') named.push(e.pubkey);
    }
    if (replyTo) {
      const { root } = threadRefs(replyTo);
      tags.push(...replyTags(replyTo, hint, { root: root && (root.author ?? this.client.store.get(root.id)?.pubkey), named }));
    }
    if (quote) tags.push(['q', isAddressable(quote.kind) ? addressOf(quote) : quote.id, hint(quote.id) ?? '', quote.pubkey]);
    const people = new Set(tagValues({ tags }, 'p'));
    if (quote) people.add(quote.pubkey);
    for (const p of named) people.add(p);
    const fixed = new Set(tagValues({ tags }, 'p'));
    for (const p of people) if (!fixed.has(p)) tags.push(['p', p]);
    for (const m of content.matchAll(/(?:^|[^\p{L}\p{N}_/&])#([\p{L}\p{N}_]+)/gu)) {
      const t = m[1]!.toLowerCase();
      if (!/^\d+$/.test(t) && !tags.some((x) => x[0] === 't' && x[1] === t)) tags.push(['t', t]);
    }
    tags.push(...imeta);
    if (warning !== undefined) tags.push(['content-warning', ...(warning.trim() ? [warning.trim()] : [])]);
    if (!poll) return this.publish({ kind: Kind.Note, content: content.trim(), tags });
    // Votes are collected where the author reads.
    const { router } = this.client;
    const me = this.client.session.pubkey;
    const relays = ((me && router.inbox(me)) || router.defaults).slice(0, 4);
    tags.push(
      ...poll.options.map((label, i) => ['option', `o${i + 1}`, label.trim()]),
      ...relays.map((u) => ['relay', u]),
      ['polltype', poll.multiple ? 'multiplechoice' : 'singlechoice'],
      ['endsAt', String(poll.endsAt)],
    );
    return this.publish({ kind: Kind.Poll, content: content.trim(), tags });
  }

  private mine = (kinds: number[], id: string, me: string) => this.client.store.query({ kinds, authors: [me], '#e': [id] });

  /** Toggles a wanted state and settles to whatever the person tapped last. */
  private busy = new Set<string>();
  private async toggle(key: string, on: boolean, apply: (on: boolean, me: string, as: Signer) => Promise<unknown>) {
    const { me, signer } = this.actor();
    this.set(key, on);
    const job = `${me}:${key}`;
    if (this.busy.has(job)) return;
    this.busy.add(job);
    try {
      const as = await signer;
      for (let want = on; ; want = this.overlay.get()[key]!) {
        this.stillActive(me);
        await apply(want, me, as);
        if (this.client.session.pubkey !== me || this.overlay.get()[key] === want) break;
      }
    } finally {
      this.busy.delete(job);
      if (this.client.session.pubkey === me) this.set(key, undefined);
    }
  }

  setLiked(note: NostrEvent, on: boolean): Promise<void> {
    return this.toggle(`like:${note.id}`, on, async (want, me, as) => {
      // Older apps name the whole conversation in a reaction: one to a reply also mentions the first note. "-" is a dislike.
      const existing = this.mine([Kind.Reaction], note.id, me).filter((e) => reactionTarget(e) === note.id && e.content !== '-');
      if (want && !existing.length)
        await this.publish({ kind: Kind.Reaction, content: '+', tags: this.aboutTags(note) }, { as });
      if (!want && existing.length) await this.remove(existing, as);
    });
  }
  private aboutTags = (note: NostrEvent) => [
    ['e', note.id, this.client.store.seenOn(note.id)[0] ?? '', note.pubkey],
    ...(isAddressable(note.kind) ? [['a', addressOf(note), this.client.store.seenOn(note.id)[0] ?? '', note.pubkey]] : []),
    ['p', note.pubkey],
    ['k', String(note.kind)],
  ];
  /** Reacts with an emoji in place of a heart, or of another emoji chosen before. */
  async react(note: NostrEvent, emoji: string): Promise<void> {
    const { me, signer } = this.actor();
    const key = `like:${note.id}`;
    const job = `${me}:${key}`;
    // A like that is being signed would be missed below and stay next to this.
    if (this.busy.has(job)) throw new Error('Your last reaction is still being sent. Try again in a moment.');
    this.busy.add(job);
    this.set(key, true);
    try {
      const as = await signer;
      this.stillActive(me);
      const old = this.mine([Kind.Reaction], note.id, me).filter((e) => reactionTarget(e) === note.id && e.content !== '-');
      if (old.some((e) => readReaction(e)?.text === emoji)) return;
      await this.publish({ kind: Kind.Reaction, content: emoji, tags: this.aboutTags(note) }, { as });
      if (old.length) await this.remove(old, as);
    } finally {
      this.busy.delete(job);
      if (this.client.session.pubkey === me) this.set(key, undefined);
    }
  }
  setReposted(note: NostrEvent, on: boolean): Promise<void> {
    return this.toggle(`repost:${note.id}`, on, async (want, me, as) => {
      const existing = this.mine([Kind.Repost, Kind.GenericRepost], note.id, me);
      if (want && !existing.length)
        await this.publish(
          note.kind === Kind.Note
            ? { kind: Kind.Repost, content: JSON.stringify(note), tags: [['e', note.id, this.client.store.seenOn(note.id)[0] ?? '', note.pubkey], ['p', note.pubkey]] }
            : { kind: Kind.GenericRepost, content: JSON.stringify(note), tags: this.aboutTags(note) },
          { as },
        );
      if (!want && existing.length) await this.remove(existing, as);
    });
  }
  /** Ask relays to delete the person's own events (NIP-09). */
  async remove(events: NostrEvent[], as?: Signer): Promise<NostrEvent> {
    const signer = as ?? (await this.actor().signer);
    const { router, store } = this.client;
    // The request has to reach every place the originals went to, such as the inboxes of people who were answered.
    const people = [...new Set(events.flatMap((e) => tagValues(e, 'p')))].filter((p) => !router.list(p)).slice(0, 40);
    if (people.length) await this.client.loadCached({ kinds: [Kind.RelayList], authors: people });
    const relays = new Set(router.writeRelays(signer.pubkey)?.slice(0, 8) ?? router.defaults);
    for (const e of events) for (const u of [...router.publishTargets(e), ...store.seenOn(e.id)]) relays.add(u);
    const kinds = [...new Set(events.map((e) => String(e.kind)))];
    return this.publish({ kind: Kind.Delete, content: '', tags: [...events.map((e) => ['e', e.id]), ...events.filter((e) => isAddressable(e.kind)).map((e) => ['a', addressOf(e)]), ...kinds.map((k) => ['k', k])] }, { as: signer, relays: [...relays] });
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
  /** Hidden because of who wrote it, or for a muted word, topic or conversation in it. Never one's own. */
  isHidden = (e: NostrEvent): boolean => {
    if (this.muted.has(e.pubkey)) return true;
    if (e.pubkey === this.client.session.pubkey) return false;
    let hit = this.judged.get(e);
    if (hit === undefined) this.judged.set(e, (hit = mutedContent(e, this.rules)));
    return hit;
  };

  private computeMutes() {
    const me = this.client.session.pubkey;
    const e = me ? this.client.store.replaceable(Kind.Mutes, me) : undefined;
    // The private part first: it can only be read later, and calls back here.
    this.privateMutes.follow(me, e?.content ?? '');
    const rules = muteRules([...(e?.tags ?? []), ...this.privateMutes.tags]);
    const next = new Set(rules.people);
    for (const [k, v] of Object.entries(this.overlay.get())) {
      if (!k.startsWith('mute:')) continue;
      if (v) next.add(k.slice(5));
      else next.delete(k.slice(5));
    }
    if (rules.key === this.rules.key && next.size === this.muted.size && [...next].every((p) => this.muted.has(p))) return;
    if (rules.key !== this.rules.key) this.judged = new WeakMap();
    this.rules = rules;
    this.muted = next;
    this.muteVersion.set((v) => v + 1);
  }

  follow(pubkeys: string[]): Promise<void> {
    return this.editPeople(Kind.Contacts, 'follow', pubkeys, true);
  }
  unfollow(pubkeys: string[]): Promise<void> {
    return this.editPeople(Kind.Contacts, 'follow', pubkeys, false);
  }
  async setMuted(pubkey: string, on: boolean): Promise<void> {
    // That part belongs to the app that wrote it and is never changed here.
    if (!on && this.privateMutes.tags.some((t) => t[0] === 'p' && t[1] === pubkey)) throw new Error('You muted them privately in another app. Unmute them there.');
    return this.editPeople(Kind.Mutes, 'mute', [pubkey], on);
  }
  /** Everything the mute list hides, in the order it was added. */
  mutedEntries(): MutedEntry[] {
    const me = this.client.session.pubkey;
    const own = (me && this.client.store.replaceable(Kind.Mutes, me)?.tags) || [];
    const read = (tags: string[][], secret: boolean) =>
      tags.flatMap(([type, raw]): MutedEntry[] => {
        const value = raw?.trim();
        if (!value || (type !== 'p' && type !== 't' && type !== 'word' && type !== 'e')) return [];
        return (type === 'p' || type === 'e') && !isHex64(value) ? [] : [{ type, value, secret }];
      });
    const seen = new Set<string>();
    return [...read(own, false), ...read(this.privateMutes.tags, true)].filter((x) => {
      const key = mutedKey(x.type, x.value);
      return !seen.has(key) && !!seen.add(key);
    });
  }
  /** Mutes a word, a topic or a conversation (by its first note), or stops doing so. */
  async setMutedEntry(type: 't' | 'word' | 'e', value: string, on: boolean): Promise<void> {
    const key = mutedKey(type, value);
    const clean = type === 'e' ? value : fold(value.trim()).replace(type === 't' ? /^#+/ : /^$/, '');
    if (!clean) return;
    const same = (t: string[]) => !!t[1] && mutedKey(t[0]!, t[1]) === key;
    if (!on && this.privateMutes.tags.some(same)) throw new Error('You muted this privately in another app. Undo it there.');
    await this.editList(Kind.Mutes, (tags) => (on ? (tags.some(same) ? tags : [...tags, [type, clean]]) : tags.filter((t) => !same(t))));
  }

  /** Saved notes and articles, and notes pinned to the profile (NIP-51). Both lists are public. */
  isListed(list: Listing, note: NostrEvent): boolean {
    const me = this.client.session.pubkey;
    const tag = refTag(note);
    return this.overlay.get()[`${list}:${note.id}`] ?? (!!me && !!this.client.store.replaceable(LISTS[list], me)?.tags.some((t) => t[0] === tag[0] && t[1] === tag[1]));
  }
  setListed(list: Listing, note: NostrEvent, on: boolean): Promise<void> {
    const [name, value, author] = refTag(note);
    const tag = [name!, value!, this.client.store.seenOn(note.id)[0] ?? '', ...(name === 'e' ? [author!] : [])];
    return this.unlist(list, note.id, tag, on);
  }
  /** Takes something off a list whose note cannot be loaded any more. */
  forget = (list: Listing, tag: string[]) => this.unlist(list, tag[1]!, tag, false);
  private unlist = (list: Listing, id: string, tag: string[], on: boolean) =>
    this.toggle(`${list}:${id}`, on, (want) =>
      this.editList(LISTS[list], (tags) => {
        const rest = tags.filter((t) => t[0] !== tag[0] || t[1] !== tag[1]);
        return want ? (rest.length < tags.length ? tags : [...tags, tag]) : rest;
      }),
    );

  /**
   * Tells relays and other apps about a person or a note (NIP-56). It is public. Not sent to the inbox of the
   * person it is about.
   */
  report(about: { pubkey: string; note?: NostrEvent }, reason: ReportReason, words = ''): Promise<NostrEvent> {
    const { router, store } = this.client;
    const me = this.client.session.pubkey;
    const relays = [...new Set([...((me && router.writeRelays(me)) || []).slice(0, 8), ...router.defaults, ...(about.note ? store.seenOn(about.note.id).slice(0, 3) : [])])];
    return this.publish(
      { kind: Kind.Report, content: words.trim(), tags: [...(about.note ? [['e', about.note.id, reason]] : []), ['p', about.pubkey, ...(about.note ? [] : [reason])]] },
      { relays },
    );
  }

  /** Answers a poll. A later answer takes the place of an earlier one. */
  vote(poll: NostrEvent, options: string[]): Promise<NostrEvent> {
    const { router, store } = this.client;
    const me = this.client.session.pubkey;
    const theirs = router.worthwhile(tagValues(poll, 'relay'), 4, 2);
    const relays = [...new Set([...theirs, ...((me && router.writeRelays(me)) || router.defaults).slice(0, 8), ...(theirs.length ? [] : store.seenOn(poll.id).slice(0, 2))])];
    const before = store.query({ kinds: [Kind.PollVote], authors: me ? [me] : [], '#e': [poll.id] })[0];
    return this.publish({ kind: Kind.PollVote, content: '', created_at: Math.max(nowSeconds(), (before?.created_at ?? 0) + 1), tags: [['e', poll.id], ...options.map((o) => ['response', o])] }, { relays });
  }

  /** A new list of people (NIP-51). Lists are public. */
  createSet(title: string, people: string[] = []): Promise<NostrEvent> {
    const d = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('');
    return this.publish({ kind: Kind.FollowSet, content: '', tags: [['d', d], ['title', title.trim()], ...people.map((p) => ['p', p])] });
  }
  /** Changes one of the person's lists of people. Works on the version relays have, like editList. */
  editSet(d: string, change: (tags: string[][]) => string[][]): Promise<NostrEvent | null> {
    const { me, signer } = this.actor();
    const lock = `${me}:${Kind.FollowSet}:${d}`;
    const run = (this.locks.get(lock) ?? Promise.resolve())
      .catch(() => undefined)
      .then(() => exclusive(`${this.client.config.storage}:list:${lock}`, async () => {
        const as = await signer;
        this.stillActive(me);
        const current = await this.client.own.latestNamed(Kind.FollowSet, me, d);
        this.stillActive(me);
        if (!current) throw new Error('This list is gone. It may have been deleted in another app.');
        const tags = change(current.tags.map((t) => [...t]));
        if (JSON.stringify(tags) === JSON.stringify(current.tags)) return null;
        return this.publish({ kind: Kind.FollowSet, content: current.content, tags }, { as });
      }));
    this.locks.set(lock, run);
    return run;
  }
  setInSet = (d: string, pubkey: string, on: boolean) =>
    this.editSet(d, (tags) => {
      const rest = tags.filter((t) => t[0] !== 'p' || t[1] !== pubkey);
      return on ? (rest.length < tags.length ? tags : [...tags, ['p', pubkey]]) : rest;
    });
  renameSet = (d: string, title: string) => this.editSet(d, (tags) => replaceTag(tags, (t) => t[0] === 'title', ['title', title.trim()]));

  private async editPeople(kind: number, prefix: string, pubkeys: string[], on: boolean) {
    const { me } = this.actor();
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
      if (this.client.session.pubkey === me) people.forEach((p) => this.set(`${prefix}:${p}`, undefined));
    }
  }

  /**
   * Changes one of the person's replaceable lists. Lists are published whole, so an edit based on an
   * old copy would erase what other apps added: this insists on seeing the current version first.
   * Edits to the same list run one after another.
   */
  editList(kind: number, change: (tags: string[][]) => string[][], content?: string): Promise<NostrEvent | null> {
    return this.edit(kind, (current) => {
      const tags = change(current?.tags.map((t) => [...t]) ?? []);
      if (current ? JSON.stringify(tags) === JSON.stringify(current.tags) && (content === undefined || content === current.content) : !tags.length && !content) return null;
      return { tags, content: content ?? current?.content ?? '' };
    });
  }
  /** `change` gets the latest version and returns the next one, or null to leave things as they are. */
  private async edit(kind: number, change: (current: NostrEvent | undefined) => { tags: string[][]; content: string } | null): Promise<NostrEvent | null> {
    const { me, signer } = this.actor();
    const lock = `${me}:${kind}`;
    const run = (this.locks.get(lock) ?? Promise.resolve())
      .catch(() => undefined)
      .then(() => exclusive(`${this.client.config.storage}:list:${lock}`, async () => {
        const as = await signer;
        this.stillActive(me);
        await this.client.own.catchUp(kind, me);
        const current = await this.client.own.latest(kind, me);
        this.stillActive(me);
        const next = change(current);
        const done = next && (await this.publish({ kind, ...next }, { as }));
        // Before another tab gets its turn.
        if (done) await this.client.own.pass(done);
        return done;
      }));
    this.locks.set(lock, run);
    return run;
  }

  /** Puts an earlier version of a list back. What it replaces is kept as well, so this can be undone the same way. */
  restoreList(backup: NostrEvent): Promise<NostrEvent | null> {
    return this.edit(backup.kind, () => ({ tags: backup.tags, content: backup.content }));
  }

  /** Merges into the existing profile so fields other apps wrote survive. Pass '' to clear a field. */
  updateProfile(fields: ProfileFields): Promise<NostrEvent | null> {
    return this.edit(Kind.Profile, (current) => {
      let base: Record<string, unknown> = {};
      try {
        base = (JSON.parse(current?.content ?? '{}') ?? {}) as Record<string, unknown>;
      } catch {
        // Replace an unreadable profile.
      }
      const next = { ...base, ...fields };
      for (const [k, v] of Object.entries(next)) if (v === '') delete next[k as keyof typeof next];
      return { content: JSON.stringify(next), tags: current?.tags ?? [] };
    });
  }

  /**
   * Adds or changes one connection, or removes it with null. Works on the list as it is on relays, never on what
   * a screen happens to show. Someone without a list of their own starts from the standard ones.
   */
  changeRelay(url: string, to: { read: boolean; write: boolean } | null): Promise<NostrEvent | null> {
    const { router } = this.client;
    const entry = to && (to.read || to.write) ? ['r', url, ...(to.read && to.write ? [] : [to.read ? 'read' : 'write'])] : null;
    return this.editList(Kind.RelayList, (tags) => {
      const base = tags.some((t) => t[0] === 'r') ? tags : [...tags, ...router.defaults.map((u) => ['r', u])];
      const next = replaceTag(base, (t) => t[0] === 'r' && router.normalize(t[1] ?? '') === url, entry);
      const { read, write } = router.parse(next) ?? { read: [], write: [] };
      if (!write.length) throw new Error('Keep at least one connection for posting.');
      if (!read.length) throw new Error('Keep at least one connection for reading.');
      return next;
    });
  }
  /** Adds or removes one address where private messages to this person are delivered (kind 10050). */
  changeDmRelay(url: string, on: boolean): Promise<NostrEvent | null> {
    const { router } = this.client;
    return this.editList(Kind.DmRelays, (tags) => {
      const next = replaceTag(tags, (t) => t[0] === 'relay' && router.normalize(t[1] ?? '') === url, on ? ['relay', url] : null);
      if (!tagValue({ tags: next }, 'relay')) throw new Error('Keep at least one, or nobody can message you.');
      return next;
    });
  }
  /** Gives the person somewhere to receive private messages. An existing choice is left alone. */
  turnOnMessages(): Promise<NostrEvent | null> {
    const urls = this.client.router.defaults.slice(0, 2);
    return this.editList(Kind.DmRelays, (tags) => (tagValue({ tags }, 'relay') ? tags : [...tags, ...urls.map((u) => ['relay', u])]));
  }

  /** New accounts announce where they can be found. Existing lists are left alone. */
  async announceNewAccount(): Promise<void> {
    const { defaults } = this.client.router;
    await this.editList(Kind.RelayList, (tags) => (tagValue({ tags }, 'r') ? tags : [...tags, ...defaults.map((u) => ['r', u])]));
    await this.turnOnMessages();
  }
}

export type Listing = 'save' | 'pin';
const LISTS: Record<Listing, number> = { save: Kind.Bookmarks, pin: Kind.Pins };
/** How lists name an event: by address when it can be replaced, otherwise by id. */
const refTag = (e: NostrEvent) => (isAddressable(e.kind) ? ['a', addressOf(e)] : ['e', e.id, e.pubkey]);
const mutedKey = (type: string, value: string) => `${type}:${type === 't' ? fold(value.trim()).replace(/^#+/, '') : fold(value.trim())}`;

/** Swaps the first match for `next`, or adds it at the end, and drops any other match. */
function replaceTag(tags: string[][], match: (t: string[]) => boolean, next: string[] | null): string[][] {
  const at = tags.findIndex(match);
  if (at < 0) return next ? [...tags, next] : tags;
  return tags.flatMap((t, i) => (i === at && next ? [next] : match(t) ? [] : [t]));
}
