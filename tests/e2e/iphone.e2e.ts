/** What Safari does differently, imitated as far as Chromium allows. */
import { BASE, check, test, touch, until } from './harness.ts';

const FIRST = '[data-slot="0"] [data-part="when"] a';

test('iphone: copying happens during the tap', async ({ open }) => {
  const page = await open({ as: 'sam' });
  await page.locator(FIRST).click();
  await page.locator('[data-layer]').waitFor();
  await page.evaluate(() => {
    // Safari forgets the tap as soon as anything else has run.
    let tapping = false;
    addEventListener('click', () => ((tapping = true), queueMicrotask(() => setTimeout(() => (tapping = false)))), true);
    navigator.clipboard.writeText = async (t: string) => void ((window as unknown as { copied: unknown }).copied = { t, tapping });
  });
  await page.locator('[data-layer] header').getByRole('button', { name: 'More', exact: true }).click();
  await page.getByText('Copy text').click();
  await until(() => page.evaluate(() => (window as unknown as { copied?: { tapping: boolean } }).copied?.tapping), 'the text is copied within the tap');
  await until(async () => !(await page.getByRole('dialog').count()), 'the menu closes');
});

test('iphone: the reply box grows without field-sizing', async ({ open, shot }) => {
  const page = await open({ as: 'sam' });
  await page.locator(FIRST).click();
  await page.locator('form textarea').waitFor();
  await page.evaluate(() => {
    const real = CSS.supports.bind(CSS) as (...a: string[]) => boolean;
    CSS.supports = ((...a: string[]) => a[0] !== 'field-sizing' && real(...a)) as typeof CSS.supports;
  });
  const box = page.locator('form textarea');
  await box.evaluate((e: HTMLElement) => e.style.setProperty('field-sizing', 'fixed'));
  const one = (await box.boundingBox()).height;
  await box.fill('one\ntwo\nthree');
  const three = (await box.boundingBox()).height;
  check(three > one + 30, `grows from ${one}, now ${three}`);
  await shot(page, 'iphone-reply');
  await box.fill('');
  check(Math.abs((await box.boundingBox()).height - one) < 1, 'and shrinks again');
});

test('iphone: its own swipe from the edge is not played twice', async ({ open }) => {
  const page = await open({ as: 'sam' });
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'standalone', { value: true, configurable: true });
    // Before Safari 18 the event says nothing about it.
    delete (PopStateEvent.prototype as { hasUAVisualTransition?: boolean }).hasUAVisualTransition;
  });
  await page.locator(FIRST).click();
  await page.waitForTimeout(700);
  const finger = await touch(page);
  await finger.down(4, 400);
  await finger.up();
  await page.evaluate(() => history.back());
  await page.waitForTimeout(120);
  check(!(await page.locator('[data-layer]').count()), 'the screen is gone at once');
  check(await page.evaluate(() => getComputedStyle(document.querySelector('main')!).visibility === 'visible'), 'the feed is back');
});

test('iphone: the clock can be read over a light screen', async ({ open, shot }) => {
  const page = await open({ as: 'sam', path: '/' });
  await page.evaluate(() => {
    document.documentElement.setAttribute('data-white-clock', '');
    document.documentElement.style.setProperty('--safe-top', '59px');
  });
  await page.locator(FIRST).waitFor();
  await shot(page, 'iphone-clock');
  check(page.url().startsWith(BASE), 'still in the app');
});
