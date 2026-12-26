import type { EventStore } from './event-store.ts';
import type { RelayRequest } from './pool.ts';
import type { Filter, NostrEvent } from './types.ts';
import { Kind, tagValues } from './types.ts';

/**
 * Outbox model (NIP-65). People say where they write and where they read;
 * we fetch their notes from the former and deliver mentions to the latter.
 */
export interface RelayList {
  read: string[];
  write: string[];
}

export function parseRelayList(e: Pick<NostrEvent, 'tags'> | undefined, normalize: (u: string) => string | null): RelayList | null {
  if (!e) return null;
  const read = new Set<string>();
  const write = new Set<string>();
  for (const [name, url, marker] of e.tags) {
    if (name !== 'r' || !url) continue;
    const u = normalize(url);
    if (!u) continue;
    if (marker !== 'write') read.add(u);
    if (marker !== 'read') write.add(u);
  }
  return read.size || write.size ? { read: [...read], write: [...write] } : null;
}

export interface PlanOptions {
  /** How many relays should cover each author. */
  perAuthor?: number;
  maxRelays?: number;
  health?: (url: string) => number;
  /** Also read everyone from the best fallback relays. Many people list servers that are gone or refuse strangers. */
  net?: boolean;
  /** Relays that are connected anyway, and how many more connections there may be. */
  isOpen?: (url: string) => boolean;
  spare?: number;
}

/** Addresses made for one reader, such as a filtered view of someone's own. They are in many lists by mistake. */
const PERSONAL = /\/n(pub|profile)1/;
/** Connections kept free for what someone is opening right now: a thread, a person. */
const RESERVE = 2;
/** From this many relays on, a further one has to be worth its socket. */
const ENOUGH = 4;

/**
 * Chooses few relays that together cover every author `perAuthor` times.
 * Greedy set cover, breaking ties by relay health. Authors with no usable list go to the fallback relays.
 */
export function planReads(
  authors: string[],
  writeRelays: (pubkey: string) => string[] | null,
  fallback: string[],
  { perAuthor = 2, maxRelays = 10, health = () => 0, net = false, isOpen = () => false, spare = Infinity }: PlanOptions = {},
): Map<string, string[]> {
  const plan = new Map<string, Set<string>>();
  const assign = (url: string, pk: string) => {
    let s = plan.get(url);
    if (!s) plan.set(url, (s = new Set()));
    s.add(pk);
  };
  const need = new Map<string, number>();
  const byRelay = new Map<string, Set<string>>();
  for (const pk of new Set(authors)) {
    const relays = writeRelays(pk);
    if (!relays?.length) {
      for (const f of fallback) assign(f, pk);
      continue;
    }
    // Oversized lists are usually junk; the first few entries are the ones that count.
    const usable = relays.filter((u) => !PERSONAL.test(u)).slice(0, 8);
    if (!usable.length) {
      for (const f of fallback) assign(f, pk);
      continue;
    }
    need.set(pk, Math.min(perAuthor, usable.length));
    for (const url of usable) {
      let s = byRelay.get(url);
      if (!s) byRelay.set(url, (s = new Set()));
      s.add(pk);
    }
  }
  const reached = new Set<string>();
  let left = spare;
  while (need.size && byRelay.size && plan.size < maxRelays) {
    let best = '';
    let bestScore = 0;
    for (const [url, pks] of byRelay) {
      let gain = 0;
      // Someone nobody covers yet counts in full. A second source is a bonus.
      for (const pk of pks) if (need.has(pk)) gain += reached.has(pk) ? 0.5 : 1;
      if (!gain || (left <= 0 && !isOpen(url))) continue;
      // A few people's second source is not worth a connection.
      if (plan.size >= ENOUGH && gain < 1.5 && ![...pks].some((pk) => need.has(pk) && !reached.has(pk))) continue;
      const h = health(url);
      // A relay that keeps failing has to be the only option to win.
      const score = h < 0 ? gain / (1 - h * 2) : gain * (1 + h * 0.15) * (plan.has(url) ? 1.5 : 1);
      if (score > bestScore) {
        bestScore = score;
        best = url;
      }
    }
    if (!best) break;
    if (!isOpen(best)) left--;
    for (const pk of byRelay.get(best)!) {
      const n = need.get(pk);
      if (!n) continue;
      assign(best, pk);
      reached.add(pk);
      if (n === 1) need.delete(pk);
      else need.set(pk, n - 1);
    }
    byRelay.delete(best);
  }
  // Whoever is still not covered at all is read from the fallback relays.
  const covered = new Set([...plan.values()].flatMap((s) => [...s]));
  for (const pk of need.keys()) if (!covered.has(pk)) for (const f of fallback) assign(f, pk);
  if (net && fallback.length) {
    // Two, because no single one has everything.
    const best = [...fallback].sort((a, b) => health(b) - health(a)).slice(0, 2);
    for (const pk of new Set(authors)) if (!fallback.some((f) => plan.get(f)?.has(pk) && health(f) >= 0)) for (const f of best) assign(f, pk);
  }
  return new Map([...plan].map(([url, s]) => [url, [...s]]));
}

export interface RouterConfig {
  defaults: string[];
  indexers: string[];
  normalize: (url: string) => string | null;
  health?: (url: string) => number;
  isOpen?: (url: string) => boolean;
  spare?: () => number;
}

export class Router {
  readonly defaults: string[];
  readonly indexers: string[];
  constructor(
    private readonly store: EventStore,
    private readonly cfg: RouterConfig,
  ) {
    const clean = (l: string[]) => [...new Set(l.flatMap((u) => cfg.normalize(u) ?? []))];
    this.defaults = clean(cfg.defaults);
    this.indexers = clean(cfg.indexers);
  }

  normalize = (url: string) => this.cfg.normalize(url);
  parse = (tags: string[][]) => parseRelayList({ tags }, this.cfg.normalize);
  list = (pubkey: string) => parseRelayList(this.store.replaceable(Kind.RelayList, pubkey), this.cfg.normalize);
  writeRelays = (pubkey: string) => {
    const w = this.list(pubkey)?.write;
    return w?.length ? w : null;
  };
  /** Where to deliver things addressed to someone. */
  inbox = (pubkey: string) => {
    const r = this.list(pubkey)?.read;
    return r?.length ? r : null;
  };
  /** Private message inbox (kind 10050). Null means this person cannot receive private messages yet. */
  dmInbox = (pubkey: string): string[] | null => {
    const e = this.store.replaceable(Kind.DmRelays, pubkey);
    const urls = e ? tagValues(e, 'relay').flatMap((u) => this.cfg.normalize(u) ?? []) : [];
    return urls.length ? urls.slice(0, 4) : null;
  };

  /** Which of these optional addresses to ask: usable, not known to be closed, and within the number of connections. */
  worthwhile(urls: string[], max = 3, reserve = 0): string[] {
    let left = Math.max(reserve, this.cfg.spare?.() ?? Infinity);
    const out: string[] = [];
    for (const u of new Set(urls.flatMap((h) => this.cfg.normalize(h) ?? []))) {
      if (PERSONAL.test(u)) continue;
      if (out.length >= max) break;
      if (this.cfg.isOpen?.(u)) out.push(u);
      else if ((this.cfg.health?.(u) ?? 0) >= 0 && left-- > 0) out.push(u);
    }
    return out;
  }

  /** Splits filters over relays: by author where authors are given, otherwise inboxes of the tagged people, otherwise defaults. */
  requests(filters: Filter[], hints: string[] = []): RelayRequest[] {
    const out = new Map<string, Filter[]>();
    const push = (url: string, f: Filter) => {
      const l = out.get(url);
      if (l) l.push(f);
      else out.set(url, [f]);
    };
    const extra = this.worthwhile(hints, 3, RESERVE);
    const room = this.cfg.spare?.() ?? Infinity;
    for (const f of filters) {
      if (f.authors) {
        const plan = planReads(f.authors, this.writeRelays, this.defaults, {
          ...(this.cfg.health ? { health: this.cfg.health } : {}),
          ...(this.cfg.isOpen ? { isOpen: this.cfg.isOpen } : {}),
          // Someone opened a person: that is worth a connection. The feed leaves room for it.
          spare: f.authors.length <= RESERVE ? Math.max(RESERVE, room) : Math.max(0, room - RESERVE),
          net: true,
        });
        for (const [url, authors] of plan) push(url, { ...f, authors });
        for (const url of extra) if (!plan.has(url)) push(url, f);
        continue;
      }
      const urls = new Set([...this.defaults, ...extra]);
      const tagged = f['#p'];
      if (tagged?.length && tagged.length <= 3) for (const pk of tagged) for (const u of (this.inbox(pk) ?? []).slice(0, 4)) urls.add(u);
      for (const url of urls) push(url, f);
    }
    return [...out].map(([url, fs]) => ({ url, filters: fs }));
  }

  /** Own write relays, plus the read relays of everyone tagged, plus indexers for profile-like events. */
  publishTargets(event: NostrEvent): string[] {
    if (event.kind === Kind.GiftWrap) return (tagValues(event, 'p')[0] && this.dmInbox(tagValues(event, 'p')[0]!)) || [];
    const urls = new Set((this.writeRelays(event.pubkey) ?? this.defaults).slice(0, 8));
    if (([Kind.Profile, Kind.Contacts, Kind.RelayList, Kind.DmRelays] as number[]).includes(event.kind)) {
      // A new relay list must also reach the places people will look for it.
      for (const u of [...this.indexers, ...this.defaults]) urls.add(u);
      return [...urls];
    }
    const people = [...new Set(tagValues(event, 'p'))].filter((p) => p !== event.pubkey).slice(0, 12);
    for (const pk of people) for (const u of (this.inbox(pk) ?? []).slice(0, 3)) if (urls.size < 20) urls.add(u);
    return [...urls];
  }
}
