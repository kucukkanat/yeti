/**
 * Keeps --kb equal to the height of the on-screen keyboard, so anything laid out against it
 * sits right on top. iOS also tries to scroll the page to reveal inputs; undo that.
 */
export function trackKeyboard() {
  const vv = window.visualViewport;
  if (!vv) return;
  let last = -1;
  const update = () => {
    // Pinch zoom also shrinks the visual viewport.
    const covered = vv.scale > 1.05 ? 0 : Math.round(window.innerHeight - vv.height);
    const kb = covered > 80 ? covered : 0;
    if (kb !== last) {
      last = kb;
      document.documentElement.style.setProperty('--kb', `${kb}px`);
      document.documentElement.toggleAttribute('data-keyboard', kb > 0);
    }
    // Also once it has gone: iOS 26 can leave the page pushed up a little.
    if (vv.scale <= 1.05 && vv.offsetTop > 0) window.scrollTo(0, 0);
  };
  vv.addEventListener('resize', update);
  vv.addEventListener('scroll', update);
  update();
}

/** Status bar and browser toolbar colour. */
export function setThemeColor(color: string) {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (!meta || meta.getAttribute('content') === color) return;
  meta.setAttribute('content', color);
  document.documentElement.style.setProperty('--edge', color);
}
