import { unreadCount, type Conversation } from './model';

/** One delivery at a time, and a talkative person does not keep him running. */
const REST = 20_000;
const SAME = 3 * 60_000;

/** Decides which message the penguin brings: something new, unread, from someone else, since the app was opened. */
export class Postman {
  private told = new Map<string, number>();
  private last = 0;
  private known: number;
  constructor(
    private readonly me: string,
    opened: number,
  ) {
    this.known = Math.floor(opened / 1000);
  }
  next(chats: readonly Conversation[], baseline: number, now: number): Conversation | undefined {
    const fresh = chats.filter((c) => c.messages.at(-1)!.from !== this.me && c.messages.at(-1)!.at > this.known && unreadCount(c, this.me, baseline));
    if (!fresh.length) return undefined;
    // Those that were held back are not brought later: by then they are old news, and the tab shows them.
    this.known = Math.max(...fresh.map((c) => c.messages.at(-1)!.at));
    const c = fresh.find((x) => now - (this.told.get(x.key) ?? 0) > SAME);
    if (!c || now - this.last < REST) return undefined;
    this.last = now;
    this.told.set(c.key, now);
    return c;
  }
}
