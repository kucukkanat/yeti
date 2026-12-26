import { matchFilters } from 'nostr-tools/filter';
import { createStore } from '../lib/store.ts';
import { Relay, type PublishResult, type RelayOptions, type RelayStatus, type RelaySub, type Replay } from './relay.ts';
import { normalizeRelayUrl } from './relay-url.ts';
import type { Filter, NostrEvent } from './types.ts';

export interface RelayRequest {
  url: string;
  filters: Filter[];
}
export interface PoolSub {
  close(): void;
  /** Every one of these relays has sent what it had and is still sending what is new. */
  standing(urls: string[]): boolean;
}
export type RelayStatuses = Readonly<Record<string, RelayStatus>>;

/** More sockets than this drain a phone and gain nothing: a few well-chosen relays have everyone. */
const CAP = 12;
/** How long a relay that was no use stays at the back of the queue. */
const GRUDGE = 24 * 3600_000;

export class Pool {
  private relays = new Map<string, Relay>();
  /** Separate connections for private messages to others, so that no relay learns who sent them. */
  private masked = new Map<string, Relay>();
  /** Status by URL for the Connections screen. */
  readonly statuses = createStore<RelayStatuses>({});
  /** Relays that were unreachable or closed to us lately, and when. Kept between visits by the client. */
  readonly bad = new Map<string, number>();
  onbad?: () => void;
  private unlisten?: () => void;

  constructor(
    private readonly opts: RelayOptions & {
      allowLocal?: boolean;
      /** Events that must not travel over a connection that knows who we are. */
      hideSender?: (event: NostrEvent) => boolean;
      /** Connections open at once, as far as there is a choice. */
      cap?: number;
      /** Answers a challenge on those connections, with a key that means nothing. */
      maskedAuth?: RelayOptions['auth'];
    } = {},
  ) {
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      let hiddenAt = 0;
      const online = () => this.all().forEach((r) => r.refresh());
      const visible = () => {
        if (document.visibilityState === 'hidden') hiddenAt = Date.now();
        else if (hiddenAt && Date.now() - hiddenAt > 30000) online();
        else this.all().forEach((r) => r.wake());
      };
      window.addEventListener('online', online);
      document.addEventListener('visibilitychange', visible);
      this.unlisten = () => {
        window.removeEventListener('online', online);
        document.removeEventListener('visibilitychange', visible);
      };
    }
  }

  private all = () => [...this.relays.values(), ...this.masked.values()];

  normalize = (url: string) => normalizeRelayUrl(url, this.opts.allowLocal);

  relay(input: string): Relay | null {
    const url = this.normalize(input);
    if (!url) return null;
    let r = this.relays.get(url);
    if (!r) {
      r = new Relay(url, {
        ...this.opts,
        onconnect: () => this.makeRoom(),
        onverdict: (good) => this.judge(url, good),
        onstatus: () => this.statuses.set((s) => ({ ...s, [url]: this.relays.get(url)?.status ?? 'idle' })),
      });
      this.relays.set(url, r);
    }
    return r;
  }

  private maskedRelay(url: string): Relay {
    let r = this.masked.get(url);
    if (!r) this.masked.set(url, (r = new Relay(url, { ...this.opts, auth: this.opts.maskedAuth, mayAuth: undefined, onstatus: undefined })));
    return r;
  }

  /** After switching accounts: no connection may go on under the name of the previous one. */
  signOut() {
    this.relays.forEach((r) => r.signOut());
  }

  private judge(url: string, good: boolean) {
    // When nothing can be reached, the fault is on this side.
    if (!good && !this.all().some((r) => r.status === 'open')) return;
    if (good ? !this.bad.delete(url) : Date.now() - (this.bad.get(url) ?? 0) < 3600_000) return;
    if (!good) this.bad.set(url, Date.now());
    this.onbad?.();
  }

  private busy = () => this.all().filter((r) => r.status === 'connecting' || (r.status === 'open' && !r.idleSince)).length;
  /** Closes what nobody uses, longest unused first, before one more socket opens. */
  private makeRoom() {
    const open = this.all().filter((r) => r.status === 'connecting' || r.status === 'open');
    const idle = open.filter((r) => r.idleSince).sort((a, b) => a.idleSince - b.idleSince);
    for (let n = open.length + 1 - (this.opts.cap ?? CAP); n > 0 && idle.length; ) if (idle.shift()!.release()) n--;
  }
  /** Connections that may still be opened when there is a choice. Unused ones make way. */
  spare = () => Math.max(0, (this.opts.cap ?? CAP) - this.busy());
  /** Using this relay does not take another socket. */
  isOpen = (url: string) => ['open', 'connecting'].includes(this.relays.get(url)?.status ?? '');

  /** Fewer recent failures first; used when choosing among an author's relays. */
  health(url: string): number {
    const r = this.relays.get(url);
    if (r?.refused) return -4;
    if (r?.status === 'open') return 1;
    if (r?.failures) return -r.failures;
    return Date.now() - (this.bad.get(url) ?? 0) < GRUDGE ? -2 : 0;
  }

  /**
   * Opens the filters on each relay. onevent gives shape-checked, filter-matched, UNVERIFIED events.
   * oneose fires once per relay (answered is false on timeout or refusal), ondone once all have answered or timed out.
   * onagain fires whenever a relay finishes answering after that: once more after each reconnect.
   */
  subscribe(
    requests: RelayRequest[],
    h: { onevent(e: NostrEvent, url: string): void; oneose?(url: string, answered: boolean): void; onagain?(url: string, replay: Replay): void; ondone?(): void },
  ): PoolSub {
    let left = 0;
    const subs: { url: string; sub: RelaySub }[] = [];
    const valid = requests.flatMap((q) => {
      const relay = this.relay(q.url);
      return relay ? [{ relay, filters: q.filters }] : [];
    });
    left = valid.length;
    if (!left) queueMicrotask(() => h.ondone?.());
    for (const { relay, filters } of valid) {
      subs.push({
        url: relay.url,
        sub: relay.subscribe(filters, {
          onevent: (e) => {
            // `search` is relay-defined, so only the other fields are checked.
            if (matchFilters(filters, e)) h.onevent(e, relay.url);
          },
          oneose: (answered) => {
            h.oneose?.(relay.url, answered);
            if (--left === 0) h.ondone?.();
          },
          onagain: (replay) => h.onagain?.(relay.url, replay),
        }),
      });
    }
    return { close: () => subs.forEach((s) => s.sub.close()), standing: (urls) => urls.every((u) => subs.some((s) => s.url === u && s.sub.standing())) };
  }

  publish(url: string, event: NostrEvent): Promise<PublishResult> {
    const relay = this.relay(url);
    if (!relay) return Promise.resolve({ url, ok: false, message: 'not a usable address', retry: false });
    return (this.opts.hideSender?.(event) ? this.maskedRelay(relay.url) : relay).publish(event);
  }

  destroy() {
    this.unlisten?.();
    this.all().forEach((r) => r.destroy());
    this.relays.clear();
    this.masked.clear();
  }
}
