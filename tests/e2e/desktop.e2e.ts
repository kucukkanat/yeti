import { finalizeEvent } from 'nostr-tools/pure';
import { PEOPLE, type PersonId } from '../mock-relay/seed.ts';
import { check, test, until } from './harness.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
const SCROLLER = 'main [data-scroller]';
const starter = 'Sourdough update';
const say = (by: PersonId, content: string, ago = 0) => finalizeEvent({ kind: 1, created_at: Math.floor(Date.now() / 1000) - ago, content, tags: [] }, PEOPLE[by].sk);
const box = (page: any, selector: string) => page.locator(selector).first().evaluate((e: HTMLElement) => e.getBoundingClientRect().toJSON() as DOMRect);
const card = (page: any): Promise<number> => page.locator(SCROLLER).evaluate((e: HTMLElement) => Number((e.querySelector('[aria-current="true"]')?.closest('[data-slot]') as HTMLElement | null)?.dataset['slot'] ?? -1));
const NOTE = 'section[aria-label="Note"]';

test('desktop: menu, feed and the open note side by side', async ({ open, shot }) => {
  for (const mode of ['deck', 'perched'] as const) {
    const page = await open({ as: 'sam', desktop: true, mode });
    await page.getByText(starter).waitFor();
    await page.waitForTimeout(700);
    check(await page.getByRole('button', { name: 'Discover' }).getByText('Discover').isVisible(), 'the menu has words');
    await shot(page, `desktop-${mode}`);
    await page.getByText(starter).click();
    await page.locator(NOTE).getByText('Doughlores').waitFor();
    await page.waitForTimeout(600);
    const [feed, side] = [await box(page, SCROLLER), await box(page, NOTE)];
    check(side.left >= feed.right - 1 && side.width >= 340 && feed.width >= 440, `next to each other (${feed.right}, ${side.left})`);
    check(await page.evaluate(() => document.elementFromPoint(500, 400)?.closest('main') !== null), 'the feed stays in use');
    await shot(page, `desktop-thread-${mode}`);
    // Another one takes its place; one step back closes it.
    await page.locator(SCROLLER).getByRole('link', { name: /Mara Lindqvist/ }).first().click();
    await page.locator('section[aria-label="Profile"]').getByRole('heading', { name: 'Mara Lindqvist' }).waitFor();
    await page.waitForTimeout(500);
    check((await page.locator(NOTE).count()) === 0, 'the note made way');
    await shot(page, `desktop-profile-${mode}`);
    await page.keyboard.press('Escape');
    await page.getByText('Nothing open').waitFor();
    // A narrow window goes back to one column, with everything in place.
    await page.getByText(starter).click();
    await page.locator(NOTE).waitFor();
    await page.waitForTimeout(500);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    check((await box(page, NOTE)).width === 390, 'the note fills a narrow window');
    await page.keyboard.press('Escape');
    await until(async () => (await page.locator(NOTE).count()) === 0, 'closed');
    await page.waitForTimeout(300);
    check((await page.locator('main').isVisible()) && (await box(page, 'main')).left === 0, 'the feed is back');
  }
});

test('desktop: keys work without a click first', async ({ open, shot, a, world }) => {
  const page = await open({ as: 'sam', desktop: true });
  await page.getByText(starter).waitFor();
  await page.waitForTimeout(600);
  let at = 0;
  for (const [key, by] of [['j', 1], ['ArrowDown', 1], ['PageDown', 1], ['Space', 1], ['k', -1], ['ArrowUp', -1], ['PageUp', -1], ['Shift+Space', -1]] as const) {
    await page.keyboard.press(key);
    at += by;
    await until(async () => (await card(page)) === at, `${key} leads to card ${at} (${await card(page)})`);
  }
  await page.waitForTimeout(500);
  // Quick presses add up.
  for (let i = 0; i < 3; i++) await page.keyboard.press('j');
  await until(async () => (await card(page)) === 3, 'three on');
  for (let i = 0; i < 3; i++) await page.keyboard.press('k');
  await until(async () => (await card(page)) === 0, 'three back');

  await page.keyboard.press('l');
  await until(() => a.received.some((e) => e.kind === 7 && e.tags.some((t) => t[1] === world.notes['starter']!.id)), 'liked');
  await page.keyboard.press('r');
  await page.locator(NOTE).getByLabel('Your reply').waitFor();
  await until(() => page.evaluate(() => document.activeElement?.tagName === 'TEXTAREA'), 'ready to type');
  await page.keyboard.type('jkln? all of them');
  check((await page.getByLabel('Your reply').inputValue()) === 'jkln? all of them', 'typing is typing');
  check((await card(page)) === 0, 'and moves nothing');
  await page.keyboard.press('Escape');
  await page.getByText('Nothing open').waitFor();

  await page.keyboard.press('?');
  await page.getByRole('dialog', { name: 'Keyboard shortcuts' }).getByText('Next note').waitFor();
  await page.waitForTimeout(600);
  await shot(page, 'desktop-shortcuts');
  await page.keyboard.press('j');
  await page.waitForTimeout(300);
  check((await card(page)) === 0, 'nothing moves behind the sheet');
  await page.keyboard.press('Escape');
  await until(async () => (await page.getByRole('dialog').count()) === 0, 'sheet closed');
  await page.keyboard.press('n');
  await page.getByLabel('Note text').waitFor();
  await page.keyboard.press('Escape');
  await until(async () => (await page.getByRole('dialog').count()) === 0, 'composer closed');

  const list = await open({ as: 'sam', desktop: true, mode: 'perched' });
  await list.getByText(starter).waitFor();
  await list.waitForTimeout(600);
  for (let i = 0; i < 3; i++) {
    await list.keyboard.press('j');
    await list.waitForTimeout(700);
  }
  const chosen = await box(list, '[data-chosen][data-row]');
  check(chosen.top > 40 && chosen.top < 200, `the chosen note is in view (${chosen.top})`);
  await shot(list, 'desktop-perched-keys');
});

test('desktop: the wheel moves one card at a time', async ({ open }) => {
  const page = await open({ as: 'sam', desktop: true });
  await page.getByText(starter).waitFor();
  await page.waitForTimeout(600);
  await page.mouse.move(500, 400);
  let at = 0;
  for (const [n, delta] of [[1, 100], [3, 100], [5, 100], [20, 15]] as const) {
    for (let i = 0; i < n; i++) await page.mouse.wheel(0, delta);
    at++;
    await page.waitForTimeout(900);
    check((await card(page)) === at, `${n} x ${delta} leads to card ${at} (${await card(page)})`);
  }
  await page.mouse.wheel(0, -100);
  await page.waitForTimeout(900);
  check((await card(page)) === at - 1, 'and back');
});

test('deck: the next author shows below a notch and above the tab bar', async ({ open, shot }) => {
  const page = await open({ as: 'sam' });
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--safe-top', '59px');
    document.documentElement.style.setProperty('--safe-bottom', '34px');
    dispatchEvent(new Event('resize'));
  });
  await page.setViewportSize({ width: 390, height: 843 });
  await page.getByText(starter).waitFor();
  await page.waitForTimeout(500);
  const who = (i: number) => box(page, `[data-slot="${i}"] [data-part="who"]`);
  const bar = (await box(page, 'nav[aria-label="Main"] > div')).top;
  check((await who(0)).top >= 59, `clear of the status bar (${(await who(0)).top})`);
  const next = await box(page, '[data-slot="1"] [data-part="avatar"]');
  check(next.bottom <= bar + 4, `the next face is above the bar (${next.bottom}, ${bar})`);
  await shot(page, 'deck-notch');
  await page.locator(SCROLLER).evaluate((e: HTMLElement) => e.scrollTo({ top: e.querySelector<HTMLElement>('[data-slot]')!.offsetHeight, behavior: 'instant' }));
  await page.waitForTimeout(300);
  check((await who(1)).top >= 59, 'and makes room when it arrives');
});

test('deck: links are chips, and two cards of one colour stay apart', async ({ open, shot, a }) => {
  a.add(say('rafa', 'Same colour as the one below'));
  a.add(say('sam', 'Worth reading before the weekend: https://www.example.com/articles/2026/12/a-very-long-title-that-goes-on-and-on?ref=feed', -1));
  const page = await open({ as: 'sam' });
  const link = page.locator('[data-slot="0"] a[href^="https://www.example.com"]');
  await link.waitFor();
  await page.waitForTimeout(500);
  const r = await link.boundingBox();
  check((await link.innerText()) === 'example.com' && r.height <= 50, `one line with the host (${r.height})`);
  const tint = (i: number) => page.locator(`[data-slot="${i}"] article`).evaluate((e: HTMLElement) => getComputedStyle(e).backgroundColor);
  check((await tint(0)) !== (await tint(1)) && (await tint(1)) !== (await tint(2)), 'neighbours differ');
  await shot(page, 'deck-link');
});

test('perched: the small bar has room for the title and the news', async ({ open, shot, a }) => {
  const page = await open({ as: 'sam', mode: 'perched' });
  await page.getByText(starter).waitFor();
  await page.waitForTimeout(500);
  await page.locator(SCROLLER).evaluate((e: HTMLElement) => e.scrollTo({ top: 900, behavior: 'instant' }));
  await page.waitForTimeout(200);
  a.add(say('tobi', 'one'));
  a.add(say('mara', 'two'));
  const pill = page.getByRole('button', { name: '2 new', exact: true }).filter({ visible: true });
  await pill.waitFor();
  for (const width of [390, 375, 360, 320]) {
    await page.setViewportSize({ width, height: 700 });
    await page.waitForTimeout(500);
    const title = await page.locator('main [data-on] > span').first().evaluate((e: HTMLElement) => e.getBoundingClientRect().right);
    check((await pill.boundingBox()).x - title >= 12, `room at ${width} (${(await pill.boundingBox()).x - title})`);
  }
  await shot(page, 'perched-bar-320');
});

test('perched: tapping someone lands on their note, however tall the rows on the way', async ({ open, a }) => {
  a.add(say('sam', Array.from({ length: 9 }, (_, i) => `Line ${i} of something long that wraps around on a phone`).join('\n')));
  a.add(say('sam', 'short', 1));
  a.add(say('sam', 'short too', 2));
  for (let i = 0; i < 3; i++) {
    const page = await open({ as: 'sam', mode: 'perched' });
    await page.getByText('Line 0').waitFor();
    await page.getByRole('button', { name: /Latest note from Ines/ }).click();
    await page.waitForTimeout(2000);
    const tops: number[] = await page.locator('main [data-row]').evaluateAll((all: HTMLElement[]) => all.filter((e) => e.querySelector('a[aria-label^="Ines"]')).map((e) => e.getBoundingClientRect().top));
    check(tops.some((t) => Math.abs(t - 60) < 3), `right below the bar (${tops.map(Math.round).join()})`);
  }
});
