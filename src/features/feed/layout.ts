/** Positions of rows with unknown heights. Heights are remembered by id, so they survive inserts and mode switches. */
export class RowLayout {
  private heights = new Map<string, number>();
  private ids: string[] = [];
  private index = new Map<string, number>();
  private starts: number[] = [0];
  constructor(private readonly estimate = 180) {}

  setRows(ids: string[]) {
    this.ids = ids;
    this.index = new Map(ids.map((id, i) => [id, i]));
    this.compute();
  }
  /** Returns true when the height is news. */
  measure(id: string, height: number): boolean {
    if (!height || Math.abs((this.heights.get(id) ?? -1) - height) < 0.5) return false;
    this.heights.set(id, height);
    return true;
  }
  compute() {
    // Unseen rows are assumed to be like the seen ones, which keeps the total steady while scrolling.
    let known = 0;
    for (const h of this.heights.values()) known += h;
    const guess = this.heights.size > 3 ? known / this.heights.size : this.estimate;
    this.starts = [0];
    let y = 0;
    for (const id of this.ids) this.starts.push((y += this.heights.get(id) ?? guess));
  }
  get total() {
    return this.starts.at(-1)!;
  }
  indexOf = (id: string) => this.index.get(id) ?? -1;
  /** Top of a row, or undefined when it is not in the list. */
  top(id: string): number | undefined {
    const i = this.index.get(id);
    return i === undefined ? undefined : this.starts[i];
  }
  topAt = (i: number) => this.starts[i] ?? this.total;
  /** Index of the row covering this offset. */
  at(y: number): number {
    let lo = 0;
    let hi = Math.max(0, this.ids.length - 1);
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.starts[mid]! <= y) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }
  /** First and one-past-last row touching the range. */
  range(from: number, to: number): [number, number] {
    if (!this.ids.length) return [0, 0];
    return [this.at(Math.max(0, from)), this.at(Math.max(0, to)) + 1];
  }
}

/** When rows come and go, the row the reader is on, or the nearest one that is left. */
export function keepPlace(before: string[], after: string[], current: string | undefined): string | undefined {
  if (!current) return undefined;
  const has = new Set(after);
  if (has.has(current)) return current;
  const i = before.indexOf(current);
  if (i < 0) return undefined;
  for (let j = i + 1; j < before.length; j++) if (has.has(before[j]!)) return before[j];
  for (let j = i - 1; j >= 0; j--) if (has.has(before[j]!)) return before[j];
  return undefined;
}
