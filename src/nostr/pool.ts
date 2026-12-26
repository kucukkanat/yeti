import { matchFilters } from 'nostr-tools/filter';
import { createStore } from '../lib/store.ts';
import { Relay, type PublishResult, type RelayOptions, type RelayStatus, type RelaySub } from './relay.ts';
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

export class Pool {
  private relays = new Map<string, Relay>();
  /** Separate connections for private messages to others, so that no relay learns who sent them. */
  private masked = new Map<string, Relay>();
  /** Status by URL for the Connections screen. */
  readonly statuses = createStore<RelayStatuses>({});
  private unlisten?: () => void;

  constructor(
    private readonly opts: RelayOptions & {
      allowLocal?: boolean;
      /** Events that must not travel over a connection that knows who we are. */
      hideSender?: (event: NostrEvent) => boolean;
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

  /** Fewer recent failures first; used when choosing among an author's relays. */
  health(url: string): number {
    const r = this.relays.get(url);
    if (!r) return 0;
    return r.status === 'open' ? 1 : -r.failures;
  }

  /**
   * Opens the filters on each relay. onevent gives shape-checked, filter-matched, UNVERIFIED events.
   * oneose fires once per relay (answered is false on timeout or refusal), ondone once all have answered or timed out.
   */
  subscribe(
    requests: RelayRequest[],
    h: { onevent(e: NostrEvent, url: string): void; oneose?(url: string, answered: boolean): void; ondone?(): void },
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
