import { matchFilters } from 'nostr-tools/filter';
import { createStore } from '../lib/store.ts';
import { Relay, type PublishResult, type RelayOptions, type RelayStatus } from './relay.ts';
import { normalizeRelayUrl } from './relay-url.ts';
import type { Filter, NostrEvent } from './types.ts';

export interface RelayRequest {
  url: string;
  filters: Filter[];
}
export interface PoolSub {
  close(): void;
}
export type RelayStatuses = Readonly<Record<string, RelayStatus>>;

export class Pool {
  private relays = new Map<string, Relay>();
  /** Status by URL for the Connections screen. */
  readonly statuses = createStore<RelayStatuses>({});
  private unlisten?: () => void;

  constructor(private readonly opts: RelayOptions & { allowLocal?: boolean } = {}) {
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      let hiddenAt = 0;
      const online = () => this.relays.forEach((r) => r.refresh());
      const visible = () => {
        if (document.visibilityState === 'hidden') hiddenAt = Date.now();
        else if (hiddenAt && Date.now() - hiddenAt > 30000) online();
        else this.relays.forEach((r) => r.wake());
      };
      window.addEventListener('online', online);
      document.addEventListener('visibilitychange', visible);
      this.unlisten = () => {
        window.removeEventListener('online', online);
        document.removeEventListener('visibilitychange', visible);
      };
    }
  }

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
    const subs: PoolSub[] = [];
    const valid = requests.flatMap((q) => {
      const relay = this.relay(q.url);
      return relay ? [{ relay, filters: q.filters }] : [];
    });
    left = valid.length;
    if (!left) queueMicrotask(() => h.ondone?.());
    for (const { relay, filters } of valid) {
      subs.push(
        relay.subscribe(filters, {
          onevent: (e) => {
            // `search` is relay-defined, so only the other fields are checked.
            if (matchFilters(filters, e)) h.onevent(e, relay.url);
          },
          oneose: (answered) => {
            h.oneose?.(relay.url, answered);
            if (--left === 0) h.ondone?.();
          },
        }),
      );
    }
    return { close: () => subs.forEach((s) => s.close()) };
  }

  publish(url: string, event: NostrEvent): Promise<PublishResult> {
    const relay = this.relay(url);
    if (!relay) return Promise.resolve({ url, ok: false, message: 'not a usable address', retry: false });
    return relay.publish(event);
  }

  destroy() {
    this.unlisten?.();
    this.relays.forEach((r) => r.destroy());
    this.relays.clear();
  }
}
