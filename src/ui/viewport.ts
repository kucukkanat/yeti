const writing = () => {
  const e = document.activeElement;
  return e instanceof HTMLElement && (e.matches('textarea, input:not([type="checkbox"], [type="radio"], [type="file"], [type="button"])') || e.isContentEditable);
};

/** Scrolls the field someone writes in to where it can be seen, inside its own screen and never by moving the page. */
function reveal(bottom: number) {
  if (!writing()) return;
  const field = document.activeElement as HTMLElement;
  let box = field.parentElement;
  while (box && !(/auto|scroll/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight)) box = box.parentElement;
  if (!box) return;
  const f = field.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  const low = f.bottom + 14 - Math.min(b.bottom, bottom);
  // Room for the label above it. A field taller than the room shows its beginning.
  const high = f.top - 34 - b.top;
  if (low > 0) box.scrollTop += Math.min(low, Math.max(0, high));
  else if (high < 0) box.scrollTop += high;
}

/**
 * Keeps --kb equal to what the on-screen keyboard covers of the app, so anything laid out against it
 * sits right on top. iOS also scrolls the page to reveal inputs; undo that, but only once there is room.
 */
export function trackKeyboard() {
  const vv = window.visualViewport;
  if (!vv) return;
  let last = -1;
  const update = () => {
    // Pinch zoom also shrinks the visual viewport.
    const zoomed = vv.scale > 1.05;
    // Measured against the app itself: on iPhones innerHeight can shrink along with the keyboard while the page does not.
    const app = document.getElementById('root')?.offsetHeight || window.innerHeight;
    const covered = zoomed ? 0 : Math.round(app - vv.height);
    const kb = covered > (writing() ? 40 : 80) ? covered : 0;
    if (kb !== last) {
      last = kb;
      document.documentElement.style.setProperty('--kb', `${kb}px`);
      document.documentElement.toggleAttribute('data-keyboard', kb > 0);
      if (kb) reveal(vv.height);
    }
    // Also once it has gone: iOS 26 can leave the page pushed up a little.
    // While someone writes and no keyboard could be measured, where iOS put the page is the better guess.
    if (!zoomed && (vv.offsetTop > 0 || window.scrollY > 0) && (kb > 0 || !writing())) window.scrollTo(0, 0);
  };
  // The last event can come before the last change, so look again until the keyboard has settled.
  let timers: ReturnType<typeof setTimeout>[] = [];
  const settle = () => {
    timers.forEach(clearTimeout);
    timers = [0, 60, 150, 300, 450, 650, 1000].map((ms) => setTimeout(update, ms));
  };
  vv.addEventListener('resize', update);
  vv.addEventListener('scroll', update);
  document.addEventListener('focusin', () => {
    settle();
    // From one field to the next the keyboard stays, so nothing else would tell.
    if (last > 0) requestAnimationFrame(() => reveal(vv.height));
  });
  document.addEventListener('focusout', settle);
  window.addEventListener('resize', settle);
  update();
}

/** Status bar and browser toolbar colour. */
export function setThemeColor(color: string) {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (!meta || meta.getAttribute('content') === color) return;
  meta.setAttribute('content', color);
  document.documentElement.style.setProperty('--edge', color);
}
