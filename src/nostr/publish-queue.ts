import { createStore } from '../lib/store.ts';
import type { Database } from './db.ts';
import type { Pool } from './pool.ts';
import type { NostrEvent } from './types.ts';

export interface PublishJob {
  id: string;
  event: NostrEvent;
  /** Relays still to try, with attempts so far. */
  pending: Record<string, number>;
  accepted: string[];
  refused: Record<string, string>;
  createdAt: number;
  nextAt: number;
}
export type Delivery = 'sending' | 'sent' | 'failed';

const MAX_ATTEMPTS = 8;

/**
 * Publish outbox. Events are already signed and shown in the UI; this gets them to relays,
 * survives restarts, waits while offline and retries with backoff.
 */
export class PublishQueue {
  private jobs = new Map<string, PublishJob>();
  private running = new Set<string>();
  private timer?: ReturnType<typeof setTimeout>;
  /** Delivery state per event id for events sent in this session or still queued. */
  readonly deliveries = createStore<Readonly<Record<string, Delivery>>>({});
  /** Called once when every relay has refused or given up. */
  /** Called for each relay that took an event. */
  onaccepted?: (event: NostrEvent, url: string) => void;
  onfailed?: (event: NostrEvent, reason: string) => void;

  constructor(
    private readonly pool: Pool,
    private readonly db: Database,
    private readonly isOnline: () => boolean = () => typeof navigator === 'undefined' || navigator.onLine !== false,
    private readonly baseDelay = 3000,
  ) {
    if (typeof window !== 'undefined') window.addEventListener('online', () => this.retryNow());
  }

  async restore(): Promise<void> {
    for (const j of await this.db.jobs()) {
      if (this.jobs.has(j.id)) continue;
      this.jobs.set(j.id, j);
      this.mark(j.id, j.accepted.length ? 'sent' : 'sending');
    }
    this.retryNow();
  }

  async enqueue(event: NostrEvent, relays: string[]): Promise<void> {
    const job: PublishJob = {
      id: event.id,
      event,
      pending: Object.fromEntries(relays.map((u) => [u, 0])),
      accepted: [],
      refused: {},
      createdAt: Date.now(),
      nextAt: 0,
    };
    this.jobs.set(job.id, job);
    this.mark(job.id, 'sending');
    await this.db.putJob(job);
    this.kick();
  }

  /** Takes back something that no relay has accepted yet. Returns false when it is too late. */
  async cancel(id: string): Promise<boolean> {
    const job = this.jobs.get(id);
    if (job?.accepted.length) return false;
    this.jobs.delete(id);
    await this.db.deleteJob(id);
    return true;
  }

  get pendingCount() {
    return [...this.jobs.values()].filter((j) => !j.accepted.length).length;
  }

  retryNow() {
    for (const j of this.jobs.values()) j.nextAt = 0;
    this.kick();
  }
  stop() {
    clearTimeout(this.timer);
    this.jobs.clear();
  }

  private mark(id: string, d: Delivery) {
    this.deliveries.set((s) => (s[id] === d ? s : { ...s, [id]: d }));
  }

  private kick() {
    clearTimeout(this.timer);
    if (!this.isOnline()) return;
    const now = Date.now();
    let next = Infinity;
    for (const j of this.jobs.values()) {
      if (this.running.has(j.id)) continue;
      if (j.nextAt <= now) void this.run(j);
      else next = Math.min(next, j.nextAt);
    }
    if (next < Infinity) this.timer = setTimeout(() => this.kick(), next - now + 10);
  }

  private async run(job: PublishJob) {
    this.running.add(job.id);
    await Promise.all(
      Object.keys(job.pending).map(async (url) => {
        const r = await this.pool.publish(url, job.event);
        if (r.ok) {
          delete job.pending[url];
          job.accepted.push(url);
          this.onaccepted?.(job.event, url);
          this.mark(job.id, 'sent');
        } else {
          const attempts = (job.pending[url] ?? 0) + 1;
          // Being offline is not the relay's fault: do not use up its attempts.
          if (!this.isOnline()) return;
          if (!r.retry || attempts >= MAX_ATTEMPTS) {
            delete job.pending[url];
            job.refused[url] = r.message;
          } else job.pending[url] = attempts;
        }
      }),
    );
    this.running.delete(job.id);
    if (!this.jobs.has(job.id)) return;
    if (!Object.keys(job.pending).length) {
      this.jobs.delete(job.id);
      await this.db.deleteJob(job.id);
      if (!job.accepted.length) {
        this.mark(job.id, 'failed');
        this.onfailed?.(job.event, Object.values(job.refused)[0] ?? 'no relay to send to');
      }
      return;
    }
    const tries = Math.max(...Object.values(job.pending), 1);
    job.nextAt = Date.now() + Math.min(300000, this.baseDelay * 2 ** (tries - 1));
    await this.db.putJob(job);
    this.kick();
  }
}
