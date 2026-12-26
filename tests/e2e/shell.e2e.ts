import { signLater, LATER } from '../mock-relay/seed.ts';
import { BASE, check, test, touch, until } from './harness.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
const top = (page: any) => page.locator('section[aria-label][tabindex]').last();
const x = (page: any, selector: string): Promise<number> => page.locator(selector).last().evaluate((e: HTMLElement) => e.getBoundingClientRect().left);
const y = (page: any, selector: string): Promise<number> => page.locator(selector).last().evaluate((e: HTMLElement) => e.getBoundingClientRect().top);
const NOTE = 'section[aria-label="Note"]';
const starter = 'Sourdough update';

test('welcome creates an account at once', async ({ open, shot, a }) => {
  const page = await open();
  await page.getByRole('button', { name: 'Start' }).waitFor();
  await shot(page, 'welcome');
  await page.getByRole('button', { name: 'Start' }).click();
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await page.locator('section[aria-label="Your name"]').getByRole('button', { name: 'Skip for now' }).click();
  await page.getByText('Nobody here yet').waitFor();
  await until(() => a.received.some((e) => e.kind === 10002) && a.received.some((e) => e.kind === 10050), 'relay lists published');
  await page.getByRole('button', { name: 'You' }).click();
  await page.getByText('Back up your account').waitFor();
});

test('deck feed: snap, new notes pill, no shift', async ({ open, shot, a, b }) => {
  const page = await open({ as: 'sam' });
  await page.getByText(starter).waitFor();
  check((await page.locator('article').count()) > 2, 'the next notes are ready');
  await shot(page, 'deck-light');
  a.add(signLater(LATER[0]!));
  b.add(signLater(LATER[1]!));
  await page.getByRole('button', { name: '2 new', exact: true }).waitFor();
  check((await y(page, '[data-slot="0"] article')) < 1, 'feed did not move');
  await shot(page, 'deck-new');
  await page.getByRole('button', { name: '2 new', exact: true }).click();
  await page.getByText('locked box').waitFor();
});

test('screens: push, parallax, swipe back, interrupt, history', async ({ open, shot }) => {
  const page = await open({ as: 'sam' });
  const t = await touch(page);
  await page.getByText(starter).click();
  await page.locator(NOTE).waitFor();
  await page.waitForTimeout(600);
  check((await x(page, NOTE)) === 0, 'screen arrived');
  await page.getByText('Doughlores').waitFor();
  await shot(page, 'thread-light');
  check(page.url().includes('/n/nevent1'), 'address changed');

  // Slow short drag: springs back.
  await t.drag([100, 500], [190, 505], { pause: 150 });
  await page.waitForTimeout(600);
  check((await x(page, NOTE)) === 0, 'short drag returns');

  // Held midway: follows the finger, and what is underneath is showing.
  await t.drag([60, 500], [260, 505], { release: false });
  const held = await x(page, NOTE);
  check(held > 170 && held < 210, `follows the finger (${held})`);
  await shot(page, 'swipe-midway');
  await t.up();
  await until(async () => (await page.locator(NOTE).count()) === 0, 'screen left');
  check(new URL(page.url()).pathname === '/yeti/', 'address is back');

  // Fast flick from the middle of the screen.
  await page.getByText(starter).click();
  await page.waitForTimeout(600);
  await t.drag([200, 400], [280, 402], { steps: 4, ms: 8 });
  await until(async () => (await page.locator(NOTE).count()) === 0, 'flick closes');

  // Catch the screen while it is still sliding in.
  await page.getByText(starter).click();
  await page.waitForTimeout(90);
  await t.down(350, 500);
  await page.waitForTimeout(30);
  const caught = await x(page, NOTE);
  await page.waitForTimeout(200);
  check(Math.abs((await x(page, NOTE)) - caught) < 1 && caught > 0, `held in place (${caught})`);
  await t.up();
  await page.waitForTimeout(600);
  check((await x(page, NOTE)) === 0, 'carries on after release');

  await page.goBack();
  await until(async () => (await page.locator(NOTE).count()) === 0, 'browser back closes');
  await page.goForward();
  await page.locator(NOTE).waitFor();
  await page.reload();
  await page.getByText('Doughlores').waitFor();
  await page.getByRole('button', { name: 'Back' }).click();
  await until(async () => (await page.locator(NOTE).count()) === 0, 'back after reload');
  check(await page.getByText(starter).isVisible(), 'feed is there');
});

test('pushing and popping mid-flight never leaves a screen misplaced', async ({ open }) => {
  const page = await open({ as: 'sam' });
  await page.getByText(starter).click();
  await page.waitForTimeout(700);
  // Open a profile, then a chat before the first has landed, then go back twice at once.
  await page.locator(NOTE).getByRole('link', { name: /June Park/ }).first().click();
  await page.waitForFunction(() => {
    const link = document.querySelector<HTMLElement>('section[aria-label="Profile"] a[href^="/yeti/messages/"]');
    link?.click();
    return !!link;
  });
  await page.waitForTimeout(900);
  check((await page.locator('section[aria-label]').count()) === 3, 'three screens');
  check((await x(page, 'section[aria-label="Conversation"]')) === 0, 'top is in place');
  await page.evaluate(() => {
    history.back();
    setTimeout(() => history.back(), 60);
  });
  await page.waitForTimeout(1000);
  check((await page.locator('section[aria-label]').count()) === 1, 'one screen left');
  check((await x(page, NOTE)) === 0, 'it is in place');
  check((await page.locator(NOTE).evaluate((e: HTMLElement) => getComputedStyle(e).visibility)) === 'visible', 'and visible');
});

test('sheet: drag to dismiss, spring back, post', async ({ open, shot, a }) => {
  const page = await open({ as: 'sam' });
  await page.getByText(starter).waitFor();
  const t = await touch(page);
  const SHEET = 'section[aria-label="New note"]';
  await page.getByRole('button', { name: 'New note' }).click();
  await page.waitForTimeout(600);
  await shot(page, 'compose-light');
  check(await page.getByLabel('Note text').evaluate((e: Element) => e === document.activeElement), 'text is focused');
  const rest = await y(page, SHEET);
  await t.drag([195, rest + 15], [195, rest + 120], { pause: 150 });
  await page.waitForTimeout(600);
  check((await y(page, SHEET)) === rest, 'springs back');
  // Pulling the text area at its top moves the sheet too.
  await t.drag([195, 400], [195, 790]);
  await until(async () => (await page.locator(SHEET).count()) === 0, 'sheet dismissed');
  await page.getByRole('button', { name: 'New note' }).click();
  await page.getByLabel('Note text').fill('Hello from the shell. #test');
  await page.getByRole('button', { name: 'Post', exact: true }).click();
  await until(() => a.received.some((e) => e.content.startsWith('Hello from the shell') && e.tags.some((x) => x[0] === 't')), 'note reached the relay');
  await page.locator('main').getByText('Hello from the shell').waitFor();
});

test('tabs keep scroll and scroll to top on a second tap', async ({ open, shot }) => {
  const page = await open({ as: 'sam', mode: 'perched' });
  await page.getByText(starter).waitFor();
  await shot(page, 'perched-light');
  const scroller = page.locator('main div[class*=list]').first();
  await scroller.evaluate((e: HTMLElement) => e.scrollTo(0, 900));
  await page.getByRole('button', { name: 'Discover' }).click();
  await page.getByText('Makers and menders').waitFor();
  await shot(page, 'discover-perched');
  await page.goBack();
  check(await page.getByRole('button', { name: 'Home' }).getAttribute('aria-current'), 'back leads home');
  check((await scroller.evaluate((e: HTMLElement) => e.scrollTop)) === 900, 'scroll kept');
  await page.getByRole('button', { name: 'Home' }).click();
  await until(async () => (await scroller.evaluate((e: HTMLElement) => e.scrollTop)) === 0, 'scrolled to top');
});

test('every tab and pushed stub renders in both looks and themes', async ({ open, shot }) => {
  for (const mode of ['deck', 'perched'] as const)
    for (const dark of [false, true]) {
      const page = await open({ as: 'sam', mode, dark });
      const tag = `${mode}-${dark ? 'dark' : 'light'}`;
      await page.getByText(starter).waitFor();
      await shot(page, `home-${tag}`);
      for (const tab of ['Discover', 'Messages', 'Activity', 'You']) {
        await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: new RegExp(`^${tab}`) }).click();
        await page.getByRole('heading', { name: tab, exact: true }).waitFor();
        await page.waitForTimeout(500);
        await shot(page, `${tab.toLowerCase()}-${tag}`);
      }
      await page.getByRole('link', { name: /Settings/ }).click();
      await page.waitForTimeout(600);
      await shot(page, `settings-${tag}`);
      await page.goBack();
      await page.waitForTimeout(500);
      await page.getByRole('button', { name: 'Home' }).click();
      await page.getByText(starter).click();
      await page.getByText('Doughlores').waitFor();
      await page.waitForTimeout(600);
      await shot(page, `thread-${tag}`);
    }
});

test('deep links open on top of a tab', async ({ open, world }) => {
  const page = await open({ as: 'sam' });
  await page.getByText(starter).waitFor();
  const href = await page.evaluate((id: string) => id, world.notes['snow']!.pubkey);
  await page.goto(`${BASE}/p/${href}`);
  await page.getByRole('heading', { name: 'Mara Lindqvist' }).waitFor();
  await page.getByRole('button', { name: 'Back' }).click();
  await until(async () => (await top(page).count()) === 0, 'back stays in the app');
  check(await page.getByRole('heading', { name: 'Discover' }).isVisible(), 'the right tab is underneath');
});

test('starts offline from the cache', async ({ open, shot }) => {
  const page = await open({ as: 'sam' });
  await page.getByText(starter).waitFor();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.waitForTimeout(1500);
  await page.context().setOffline(true);
  await page.reload();
  await page.getByText(starter).waitFor({ timeout: 3000 });
  await shot(page, 'offline');
});

test('desktop', async ({ open, shot }) => {
  const page = await open({ as: 'sam', desktop: true });
  await page.getByText(starter).click();
  await page.getByText('Doughlores').waitFor();
  await page.waitForTimeout(600);
  await shot(page, 'desktop');
  await page.keyboard.press('Escape');
  await until(async () => (await page.locator(NOTE).count()) === 0, 'Escape goes back');
});
