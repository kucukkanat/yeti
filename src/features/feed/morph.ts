import { calm, move } from '@/ui';

/** What the note on screen looked like before the switch. */
export interface Snapshot {
  id: string;
  card: DOMRect;
  avatar: DOMRect | undefined;
  text: DOMRect | undefined;
  size: number;
  color: string;
  /** What the feed itself was painted on. */
  paper: string;
}
const part = (root: Element, name: string) => root.querySelector<HTMLElement>(`[data-part="${name}"]`);

export function snapshot(root: HTMLElement, id: string | undefined): Snapshot | undefined {
  const note = id && root.querySelector<HTMLElement>(`[data-note="${id}"]`);
  if (!note) return undefined;
  const text = part(note, 'text');
  return {
    id,
    card: note.getBoundingClientRect(),
    avatar: part(note, 'avatar')?.getBoundingClientRect(),
    text: text?.getBoundingClientRect(),
    size: text ? parseFloat(getComputedStyle(text).fontSize) : 18,
    color: getComputedStyle(note).getPropertyValue('--tint'),
    paper: getComputedStyle(root).getPropertyValue('--bg'),
  };
}

/** Springs an element from another rectangle, matching the top left corner, with its own scale. */
function from(el: HTMLElement, rect: DOMRect, scale: number, delay = 0, fade = false) {
  el.style.transformOrigin = '0 0';
  const now = el.getBoundingClientRect();
  return move(el)
    .set({ x: rect.left - now.left, y: rect.top - now.top, scale, ...(fade ? { opacity: 0 } : {}) })
    .to({ x: 0, y: 0, scale: 1, ...(fade ? { opacity: 1 } : {}) }, { spring: 'gentle', delay })
    .then(() => {
      el.style.transformOrigin = '';
    });
}

/**
 * Turns the card into its row, or the row into its card: the colour stretches, the avatar and the words
 * travel, everything around it arrives a moment later. Only transforms, so the feed is usable meanwhile.
 */
export function morph(root: HTMLElement, s: Snapshot, to: 'deck' | 'perched') {
  if (calm()) return;
  const note = root.querySelector<HTMLElement>(`[data-note="${s.id}"]`);
  if (!note) return;
  const r = note.getBoundingClientRect();
  const home = root.getBoundingClientRect();

  // The colour, stretched between both shapes. Clipped to the feed.
  const box = document.createElement('div');
  box.setAttribute('aria-hidden', 'true');
  box.style.cssText = `position:absolute;pointer-events:none;transform-origin:0 0;border-radius:28px;left:${r.left - home.left}px;top:${r.top - home.top}px;width:${r.width}px;height:${r.height}px;background:${s.color}`;
  const start = { x: s.card.left - r.left, y: s.card.top - r.top, scaleX: s.card.width / r.width, scaleY: s.card.height / r.height };
  if (to === 'perched') {
    box.style.zIndex = '1';
    root.append(box);
    void move(box).set({ ...start, opacity: 1 }).to({ x: 0, y: 0, scaleX: 1, scaleY: 1, opacity: 0 }, { spring: 'gentle' }).then(() => box.remove());
  } else {
    // Above the backdrop, below the cards.
    root.insertBefore(box, root.querySelector('[data-scroller]'));
    // The page of the list stays behind a moment longer, so light does not turn to dark at once.
    const paper = document.createElement('div');
    paper.setAttribute('aria-hidden', 'true');
    paper.style.cssText = `position:absolute;inset:0;pointer-events:none;background:${s.paper}`;
    root.insertBefore(paper, box);
    void move(paper).set({ opacity: 1 }).to({ opacity: 0 }, { spring: 'gentle' }).then(() => paper.remove());
    const names = part(note, 'names');
    if (names) void move(names).set({ opacity: 0 }).to({ opacity: 1 }, { spring: 'gentle', delay: 120 });
    note.style.background = 'transparent';
    void move(box)
      .set(start)
      .to({ x: 0, y: 0, scaleX: 1, scaleY: 1 }, { spring: 'gentle' })
      .then(() => {
        note.style.background = '';
        box.remove();
      });
  }
  const avatar = part(note, 'avatar');
  if (avatar && s.avatar) void from(avatar, s.avatar, s.avatar.width / Math.max(1, avatar.getBoundingClientRect().width));
  const text = part(note, 'text');
  if (text && s.text) void from(text, s.text, s.size / parseFloat(getComputedStyle(text).fontSize), 0, true);

  if (to === 'perched') {
    const top = part(root, 'header');
    if (top) void move(top).set({ y: -top.offsetHeight }).to({ y: 0 }, { spring: 'gentle' }).then(() => (top.style.transform = ''));
    for (const row of root.querySelectorAll<HTMLElement>('[data-row]')) {
      const inner = row.firstElementChild as HTMLElement;
      if (inner.contains(note)) continue;
      const away = Math.abs(row.getBoundingClientRect().top - r.top);
      void move(inner).set({ y: 60, opacity: 0 }).to({ y: 0, opacity: 1 }, { spring: 'snappy', delay: 90 + Math.min(260, away / 3) });
    }
  } else {
    const tools = part(note, 'tools');
    if (tools) void move(tools).set({ y: 60, opacity: 0 }).to({ y: 0, opacity: 1 }, { spring: 'bouncy', delay: 140 });
    // The person underneath comes up last.
    const next = note.closest('[data-slot]')?.nextElementSibling?.querySelector<HTMLElement>('[data-nudge]');
    if (next) void move(next).set({ y: 170 }).to({ y: 0 }, { spring: 'gentle', delay: 90 });
  }
}
