import { calm, move } from '@/ui';

/**
 * The written note leaves the composer: it folds, then sails to the top of the feed, where the real one lands.
 * A copy does the flying, so the sheet can close underneath at its own pace.
 */
export function flyToFeed(paper: HTMLElement | null, text: string) {
  if (!paper || calm()) return;
  const r = paper.getBoundingClientRect();
  const sheet = paper.closest<HTMLElement>('[role="dialog"]');
  const copy = document.createElement('div');
  copy.setAttribute('aria-hidden', 'true');
  copy.textContent = text.slice(0, 180);
  const height = Math.min(230, Math.max(110, r.height));
  copy.style.cssText = `position:fixed;z-index:30;pointer-events:none;overflow:hidden;box-sizing:border-box;left:${r.left + 14}px;top:${r.top}px;width:${r.width - 28}px;height:${height}px;padding:20px 22px;border-radius:26px;font-weight:800;font-size:24px;line-height:1.15;box-shadow:0 14px 40px rgb(8 10 24 / .28);color:${getComputedStyle(paper).color};background:${sheet ? getComputedStyle(sheet).backgroundColor : '#fff'}`;
  document.body.append(copy);
  const m = move(copy);
  void (async () => {
    await Promise.race([m.to({ scaleY: 0.34, scaleX: 0.86, rotate: -3 }, { spring: 'snappy' }), new Promise((ok) => setTimeout(ok, 130))]);
    void m.to({ y: -r.top + 40, scaleX: 0.42, scaleY: 0.2, rotate: 9, opacity: 0 }, { spring: 'gentle', velocity: { y: 500, x: 260 } });
    setTimeout(() => copy.remove(), 700);
  })();
}
