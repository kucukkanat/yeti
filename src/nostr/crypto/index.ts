import type { NostrEvent } from '../types.ts';
import type { Ops } from './ops.ts';

/** Typed proxy to the crypto worker. Falls back to running inline where workers do not exist (tests). */
let worker: Worker | undefined;
let n = 0;
const waiting = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();

function getWorker(): Worker | undefined {
  if (worker || typeof Worker === 'undefined') return worker;
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'crypto' });
  worker.onmessage = (m: MessageEvent<{ n: number; ok?: unknown; err?: string }>) => {
    const w = waiting.get(m.data.n);
    waiting.delete(m.data.n);
    if (m.data.err !== undefined) w?.reject(new Error(m.data.err));
    else w?.resolve(m.data.ok);
  };
  worker.onerror = () => {
    // The worker died. Fail what was in flight; the next call starts a new one.
    worker?.terminate();
    worker = undefined;
    for (const w of waiting.values()) w.reject(new Error('The security module stopped. Try again.'));
    waiting.clear();
  };
  return worker;
}

export const crypt = new Proxy({} as Ops, {
  get(_t, op: string) {
    return async (...args: unknown[]) => {
      const w = getWorker();
      if (!w) {
        // Every browser the app runs in has workers. Only tests get here, and this keeps a second copy out of the build.
        if (import.meta.env.PROD) throw new Error('This browser cannot keep account keys safe. Update it and try again.');
        const { ops } = await import('./ops.ts');
        return (ops[op as keyof Ops] as (...a: unknown[]) => Promise<unknown>)(...args);
      }
      return new Promise((resolve, reject) => {
        const id = ++n;
        waiting.set(id, { resolve, reject });
        w.postMessage({ n: id, op, args });
      });
    };
  },
});

/** Collects events for a moment and checks their signatures in one message to the worker. */
export class Verifier {
  private queue: { event: NostrEvent; done(ok: boolean): void }[] = [];
  private scheduled = false;

  check(event: NostrEvent): Promise<boolean> {
    return new Promise((done) => {
      this.queue.push({ event, done });
      if (this.scheduled) return;
      this.scheduled = true;
      setTimeout(() => void this.flush(), 4);
    });
  }

  private async flush() {
    this.scheduled = false;
    while (this.queue.length) {
      // Small chunks keep first paint quick when a relay sends hundreds at once.
      const batch = this.queue.splice(0, 40);
      const ok = await crypt.verify(batch.map((b) => b.event)).catch(() => batch.map(() => false));
      batch.forEach((b, i) => b.done(ok[i] ?? false));
    }
  }
}
