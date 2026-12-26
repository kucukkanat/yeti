/**
 * Shared elements between two screens. While one slides over the other, the face and the words they have in
 * common travel from one place to the other. The flight has no clock of its own: the slide moves it, so a finger
 * can catch it, scrub it and send it back like everything else.
 *
 * The upper screen says what it is about with data-hero: "note" on the element with data-note, or "person"
 * around an avatar. Underneath nothing is needed: notes have data-note and data-part, avatars have data-who.
 */
export interface Flight {
  /** 1 is where the lower screen has it, 0 where the upper one does. */
  write(p: number): void;
  transition(value: string): void;
  /** Everything back in place. Safe to call again, also after another flight has taken over. */
  land(): void;
}
interface Place {
  el: HTMLElement;
  /** Relative to its own screen, which may be pushed aside at the moment. */
  x: number;
  y: number;
  w: number;
  h: number;
}
/** Where the last touch was, to tell which of several pictures of someone was meant. */
const touched = { x: 0, y: 0, at: 0 };
if (typeof addEventListener === 'function')
  addEventListener('pointerdown', (e) => Object.assign(touched, { x: e.clientX, y: e.clientY, at: Date.now() }), { capture: true, passive: true });
/** Where each upper screen was opened from, for the way back. */
const origins = new WeakMap<HTMLElement, { x: number; y: number }>();
const REACH = 90;
/** More words than this are for reading, not for flying. */
const MOST = 48;

function place(el: HTMLElement | null | undefined, screen: HTMLElement): Place | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const s = screen.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  const p = { el, x: r.left - s.left, y: r.top - s.top, w: r.width, h: r.height };
  // Only what can be seen can fly: not scrolled away, not under a header.
  let top = 0;
  let bottom = s.height;
  for (let up = el.parentElement; up && up !== screen; up = up.parentElement)
    if (up.scrollHeight > up.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(up).overflowY)) {
      const u = up.getBoundingClientRect();
      top = u.top - s.top;
      bottom = u.bottom - s.top;
      break;
    }
  const middle = p.y + p.h / 2;
  return middle > top && middle < bottom ? p : null;
}

function copy(p: Place, box: HTMLElement): HTMLElement {
  const c = p.el.cloneNode(true) as HTMLElement;
  for (const e of [c, ...c.querySelectorAll('[data-part], [data-who]')]) for (const a of ['data-part', 'data-who']) e.removeAttribute(a);
  for (const i of c.querySelectorAll('img')) i.loading = 'eager';
  Object.assign(c.style, { position: 'absolute', left: `${p.x}px`, top: `${p.y}px`, margin: '0', transformOrigin: '0 0', backgroundColor: getComputedStyle(p.el).backgroundColor, visibility: 'visible' });
  box.append(c);
  return c;
}

interface Word extends Omit<Place, 'el'> {
  text: string;
  color: string;
  size: string;
  weight: string;
  spacing: string;
}
/** Every word and where it is, or null when there are too many or one is broken over two lines. */
function words(el: HTMLElement, screen: HTMLElement): Word[] | null {
  const s = screen.getBoundingClientRect();
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  const out: Word[] = [];
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const c = getComputedStyle(n.parentElement!);
    for (const m of (n.nodeValue ?? '').matchAll(/\S+/g)) {
      range.setStart(n, m.index);
      range.setEnd(n, m.index + m[0].length);
      const r = range.getClientRects();
      if (r.length !== 1 || out.length >= MOST) return null;
      out.push({ text: m[0], x: r[0]!.left - s.left, y: r[0]!.top - s.top, w: r[0]!.width, h: r[0]!.height, color: c.color, size: c.fontSize, weight: c.fontWeight, spacing: c.letterSpacing });
    }
  }
  return out;
}
function write(w: Word, box: HTMLElement): HTMLElement {
  const e = document.createElement('span');
  e.textContent = w.text;
  e.style.cssText = `position:absolute;white-space:pre;transform-origin:0 0;left:${w.x}px;top:${w.y}px;color:${w.color};font-size:${w.size};font-weight:${w.weight};letter-spacing:${w.spacing};line-height:${w.h}px`;
  box.append(e);
  return e;
}

/** Which line most words of a line go to, and one word of each line that makes that trip. */
function leaders(from: Word[], to: Word[]) {
  const goes = new Map<number, number>();
  const votes = new Map<string, number>();
  from.forEach((a, i) => {
    const key = `${a.y}>${to[i]!.y}`;
    const n = (votes.get(key) ?? 0) + a.w;
    votes.set(key, n);
    if (n > (votes.get(`${a.y}>${goes.get(a.y)}`) ?? 0)) goes.set(a.y, to[i]!.y);
  });
  const lower = new Map<number, number>();
  const upper = new Map<number, number>();
  from.forEach((a, i) => {
    if (goes.get(a.y) !== to[i]!.y) return;
    lower.set(a.y, i);
    upper.set(to[i]!.y, i);
  });
  return { lower, upper, lineOf: (w: Word) => goes.get(w.y) };
}

/** Tabs that are not in front keep their place on the page, but nothing takes off from there. */
const inFront = (e: Element, screen: HTMLElement) => {
  const off = e.closest('[inert]');
  return !off || off === screen || off.contains(screen);
};

/**
 * The one flight there is. What stands aside for it is hidden, so a second one over the same words would remember
 * "hidden" as how they belong and leave them that way. The first lands before anything is measured.
 */
let flying: Flight | null = null;

export function takeOff(upper: HTMLElement, lower: HTMLElement, opening: boolean): Flight | null {
  const hero = upper.querySelector<HTMLElement>('[data-hero]');
  if (!hero) return null;
  flying?.land();
  const shared: [Place, Place][] = [];
  const texts: [Word[], Word[]][] = [];
  const hide: HTMLElement[] = [];
  const both = (from: Place | null, to: Place | null) => {
    if (!from || !to) return;
    shared.push([from, to]);
    hide.push(from.el, to.el);
  };
  /** Words of one part, when both screens show the same ones. */
  const say = (name: string, a: HTMLElement | null | undefined, b: HTMLElement | null) => {
    const [p, q] = [a?.querySelector<HTMLElement>(`[data-part="${name}"]`), b?.querySelector<HTMLElement>(`[data-part="${name}"]`)];
    if (!p || !q || !place(p, lower) || !place(q, upper)) return;
    const from = words(p, lower);
    const to = from?.length ? words(q, upper) : null;
    if (!from || !to || from.length !== to.length || from.some((w, i) => w.text !== to[i]!.text)) return;
    texts.push([from, to]);
    hide.push(p, q);
  };
  const face = hero.querySelector<HTMLElement>('[data-who]');
  if (hero.dataset['hero'] === 'note') {
    const there = [...lower.querySelectorAll<HTMLElement>(`[data-note="${CSS.escape(hero.dataset['note'] ?? '')}"]`)].find((e) => inFront(e, lower));
    if (!there) return null;
    both(place(there.querySelector<HTMLElement>('[data-who]'), lower), place(face, upper));
    for (const name of ['name', 'when', 'text']) say(name, there, hero);
  } else if (face) {
    if (opening && Date.now() - touched.at < 1500) {
      const s = lower.getBoundingClientRect();
      origins.set(upper, { x: touched.x - s.left, y: touched.y - s.top });
    }
    const near = origins.get(upper);
    if (!near) return null;
    let best: Place | null = null;
    let least = REACH;
    for (const e of lower.querySelectorAll<HTMLElement>(`[data-who="${CSS.escape(face.dataset['who']!)}"]`)) {
      const p = inFront(e, lower) ? place(e, lower) : null;
      const d = p ? Math.hypot(p.x + p.w / 2 - near.x, p.y + p.h / 2 - near.y) : Infinity;
      if (d < least) [best, least] = [p, d];
    }
    both(best, place(face, upper));
    if (best) say('name', best.el.closest<HTMLElement>('[data-note], [data-person]'), hero.closest<HTMLElement>('[data-hero-words]'));
  }
  if (!hide.length) return null;

  const box = document.createElement('div');
  box.setAttribute('aria-hidden', 'true');
  box.inert = true;
  box.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none';
  const parts: { el: HTMLElement; put(p: number): void }[] = [];
  /** Moves `el`, which was laid out where the upper screen has it (or the lower one), along the line between both. */
  const fly = (el: HTMLElement, from: Omit<Place, 'el'>, to: Omit<Place, 'el'>, home: 'upper' | 'lower' = 'upper', fade = false) => {
    const [here, there] = home === 'upper' ? [to, from] : [from, to];
    const s = there.h / here.h;
    parts.push({
      el,
      put(p) {
        const away = home === 'upper' ? p : 1 - p;
        el.style.transform = `translate3d(${((there.x - here.x) * away).toFixed(2)}px,${((there.y - here.y) * away).toFixed(2)}px,0) scale(${(1 + (s - 1) * away).toFixed(4)})`;
        if (fade) el.style.opacity = String(1 - away);
      },
    });
  };
  for (const [from, to] of shared) fly(copy(to, box), from, to);
  for (const [from, to] of texts) {
    const lead = leaders(from, to);
    from.forEach((a, i) => {
      const b = to[i]!;
      const [out, into] = [lead.lower.get(a.y), lead.upper.get(b.y)];
      if (out !== undefined && into !== undefined && lead.lineOf(a) !== b.y) {
        // It ends up on another line. Crossing the others would be a tangle, so it goes out with its old line and comes in with the new one.
        const shift = (w: Word, by: number, back: 1 | -1) => ({ x: w.x + (to[by]!.x - from[by]!.x) * back, y: w.y + (to[by]!.y - from[by]!.y) * back, w: 0, h: back > 0 ? b.h : a.h });
        fly(write(a, box), a, shift(a, out, 1), 'lower', true);
        fly(write(b, box), shift(b, into, -1), b, 'upper', true);
        return;
      }
      // A word that is bolder on one side is there twice, one fading into the other.
      const differs = a.weight !== b.weight || a.color !== b.color;
      if (differs) fly(write(a, box), a, b, 'lower', true);
      fly(write(b, box), a, b, 'upper', differs);
    });
  }
  upper.after(box);
  const before = hide.map((el) => el.style.visibility);
  for (const el of hide) el.style.visibility = 'hidden';
  const flight: Flight = {
    write: (p) => parts.forEach((x) => x.put(p)),
    transition: (v) => parts.forEach(({ el }) => (el.style.transition = v && `transform ${v}, opacity ${v}`)),
    land() {
      if (flying !== flight) return;
      flying = null;
      box.remove();
      hide.forEach((el, i) => (el.style.visibility = before[i]!));
    },
  };
  return (flying = flight);
}
