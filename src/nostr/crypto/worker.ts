import { ops } from './ops.ts';

interface Request {
  n: number;
  op: keyof typeof ops;
  args: unknown[];
}
addEventListener('message', async (m: MessageEvent<Request>) => {
  const { n, op, args } = m.data;
  try {
    const fn = ops[op] as (...a: unknown[]) => Promise<unknown>;
    postMessage({ n, ok: await fn(...args) });
  } catch (e) {
    postMessage({ n, err: e instanceof Error ? e.message : 'Something went wrong with the account key.' });
  }
});
