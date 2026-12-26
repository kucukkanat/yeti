import { cleanLine, parseContent } from '@/nostr';
import { sentWhat } from './files';
import { FILE, type Conversation, type Message } from './model';

/** One line for lists. */
export function preview(m: Message): string {
  if (m.kind === FILE) return sentWhat(m);
  const c = parseContent(m);
  return cleanLine(c.text, 140) || (c.media.length ? (c.media[0]!.kind === 'video' ? 'Sent a video' : 'Sent a picture') : c.tokens.length ? 'Shared something' : 'Empty message');
}
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

/** Shown above the first message after a pause: Today 14:05, Tue 14:05, 4 Mar 14:05. */
export function momentLabel(seconds: number, now = Date.now()): string {
  const d = new Date(seconds * 1000);
  const today = new Date(now);
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (sameDay(d, today)) return `Today ${time}`;
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (sameDay(d, yesterday)) return `Yesterday ${time}`;
  if (now - d.getTime() < 6 * 86400000) return `${d.toLocaleDateString(undefined, { weekday: 'long' })} ${time}`;
  return `${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(d.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }) })} ${time}`;
}
/** A new day or a pause of more than an hour. */
export const startsMoment = (m: Message, before: Message | undefined) =>
  !before || m.at - before.at > 3600 || !sameDay(new Date(m.at * 1000), new Date(before.at * 1000));

const EMOJI = /^(?:(?:\p{Extended_Pictographic}|\p{Regional_Indicator}{2})(?:\uFE0F|\u200D|\p{Emoji_Modifier}|\p{Extended_Pictographic})*\s*){1,3}$/u;
/** One to three emoji on their own are drawn large, without a bubble. */
export const isBigEmoji = (text: string) => text.length < 40 && EMOJI.test(text);

export const lastOf = (c: Conversation) => c.messages.at(-1)!;
