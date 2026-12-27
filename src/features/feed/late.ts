/** Without a sign of reading for this long, it was a pause. */
const PAUSE = 3 * 60000;
const LONG = 20 * 60000;

/** The evening a moment belongs to: after midnight it is still the one before. Undefined by day. */
export function night(at: Date): string | undefined {
  const h = at.getHours();
  if (h >= 5 && h < 23) return undefined;
  const d = new Date(at);
  if (h < 5) d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/** Someone reading on and on. `seen` is told about every sign of it, and answers when it has been long and it is late. */
export class Sitting {
  private began = 0;
  private last = 0;
  constructor(private told: string | undefined) {}
  /** The night it is, once, or undefined. */
  seen(now: number): string | undefined {
    if (now - this.last > PAUSE) this.began = now;
    this.last = now;
    if (now - this.began < LONG) return undefined;
    const n = night(new Date(now));
    return n === this.told ? undefined : n;
  }
  tell(n: string) {
    this.told = n;
  }
}
