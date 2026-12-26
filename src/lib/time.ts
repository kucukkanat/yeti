export const nowSeconds = () => Math.floor(Date.now() / 1000);

const formats = new Map<string, Intl.DateTimeFormat>();
/** Making a formatter is slow, using one is not. */
const format = (seconds: number, o: Intl.DateTimeFormatOptions) => {
  const key = JSON.stringify(o);
  let f = formats.get(key);
  if (!f) formats.set(key, (f = new Intl.DateTimeFormat(undefined, o)));
  return f.format(seconds * 1000);
};

/** Short relative time as used in the feed: now, 6m, 2h, Tue, 4 Mar, 4 Mar 2024. */
export function shortTime(seconds: number, now = nowSeconds()): string {
  const d = now - seconds;
  if (d < 60) return 'now';
  if (d < 3600) return `${Math.floor(d / 60)}m`;
  if (d < 86400) return `${Math.floor(d / 3600)}h`;
  const date = new Date(seconds * 1000);
  if (d < 6 * 86400) return format(seconds, { weekday: 'short' });
  const sameYear = date.getFullYear() === new Date(now * 1000).getFullYear();
  return format(seconds, { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
}

/** Spoken form for VoiceOver labels. */
export const longTime = (seconds: number) =>
  format(seconds, { dateStyle: 'medium', timeStyle: 'short' });
