export const nowSeconds = () => Math.floor(Date.now() / 1000);

/** Short relative time as used in the feed: now, 6m, 2h, Tue, 4 Mar, 4 Mar 2024. */
export function shortTime(seconds: number, now = nowSeconds()): string {
  const d = now - seconds;
  if (d < 60) return 'now';
  if (d < 3600) return `${Math.floor(d / 60)}m`;
  if (d < 86400) return `${Math.floor(d / 3600)}h`;
  const date = new Date(seconds * 1000);
  if (d < 6 * 86400) return date.toLocaleDateString(undefined, { weekday: 'short' });
  const sameYear = date.getFullYear() === new Date(now * 1000).getFullYear();
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
}

/** Spoken form for VoiceOver labels. */
export const longTime = (seconds: number) =>
  new Date(seconds * 1000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
