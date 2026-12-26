import { calm, move } from '@/ui';

/** Where the book is while new notes fall out of it, in screen pixels. */
let book: { x: number; y: number; until: number } | undefined;
export const openBook = (x: number, y: number) => (book = { x, y, until: performance.now() + 400 });
/** Notes that come in now are pages from the book. Asked once, by the list that draws them. */
export function takeBook() {
  const b = book;
  book = undefined;
  return b && b.until > performance.now() && !calm() ? b : undefined;
}

/** A page leaves the book, turns in the air and grows into the note that belongs here. */
export function flyPage(el: HTMLElement, from: { x: number; y: number }, nth: number): Promise<boolean> {
  const m = move(el);
  m.set({ x: 0, y: 0, scale: 1, rotate: 0 });
  const r = el.getBoundingClientRect();
  const side = nth % 2 ? -1 : 1;
  el.setAttribute('data-page', '');
  // Paper is solid: it waits unseen for its turn instead of fading in.
  el.style.visibility = 'hidden';
  m.set({ x: from.x - r.left - r.width / 2, y: from.y - r.top - r.height / 2, scale: 34 / Math.max(1, r.width), rotate: -16 * side });
  const delay = nth * 110;
  setTimeout(() => (el.style.visibility = ''), delay);
  const landed = m.to({ x: 0, y: 0, scale: 1, rotate: 0 }, { spring: 'gentle', velocity: { x: 900 * side, y: -1100, rotate: 240 * side }, delay });
  void landed.then((ok) => ok && el.removeAttribute('data-page'));
  return landed;
}
