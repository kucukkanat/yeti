/**
 * Runs one job at a time under this name, across all tabs of the app. Where the browser has no such locks, tabs do
 * not wait for each other. Rejects when another tab does not finish in time: going ahead anyway could undo its work.
 */
export async function exclusive<T>(name: string, run: () => Promise<T>, patience = 90000): Promise<T> {
  const locks = typeof navigator === 'undefined' ? undefined : (navigator as Partial<Navigator>).locks;
  if (!locks) return run();
  const wait = new AbortController();
  const timer = setTimeout(() => wait.abort(), patience);
  let started = false;
  try {
    return (await locks.request(name, { signal: wait.signal }, () => {
      started = true;
      clearTimeout(timer);
      return run();
    })) as T;
  } catch (e) {
    if (started) throw e;
    if (wait.signal.aborted) throw new Error('The app is still busy with this in another tab. Finish it there, then try again.', { cause: e });
    // Some private windows have locks but refuse to use them.
    return run();
  } finally {
    clearTimeout(timer);
  }
}
