import { check, test, touch, until } from './harness.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
const starter = 'Sourdough update';
const settled = async (page: any) => {
  await page.getByText(starter).first().waitFor();
  await page.waitForTimeout(600);
};
/** Copies in flight sit right after the screen they belong to. */
const flying = (page: any): Promise<number> => page.locator('[data-layer] + [aria-hidden="true"]').count();
/** Everything that stood aside for a copy is back. */
const whole = (page: any): Promise<boolean> =>
  page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-who], [data-part="text"], [data-part="name"], [data-part="when"]')].every((e) => e.style.visibility !== 'hidden'));

test('motion: a note travels into its own screen, can be caught, and goes back where it was', async ({ open }) => {
  for (const mode of ['deck', 'perched'] as const) {
    const page = await open({ as: 'sam', mode });
    await settled(page);
    // The code of other screens is fetched once the first one has settled.
    await page.waitForTimeout(2200);
    const finger = await touch(page);
    const thread = page.locator('section[aria-label="Note"], section[data-layer]').last();
    if (mode === 'deck') await page.touchscreen.tap(200, 420);
    else await page.locator('[data-note]').first().tap({ position: { x: 200, y: 40 } });
    await until(async () => (await flying(page)) === 1, `${mode}: the note takes off`);
    // Caught on the way in and thrown back out.
    await finger.drag([60, 500], [330, 505], { steps: 6 });
    await until(async () => (await page.locator('[data-layer]').count()) === 0, `${mode}: back at the feed`);
    check((await flying(page)) === 0, `${mode}: nothing is left in the air`);
    check(await whole(page), `${mode}: the note is where it was`);

    // A tap that follows a throw at once counts as stopping it.
    await page.waitForTimeout(400);
    // Opened for good, then dragged half way and let go again.
    if (mode === 'deck') await page.touchscreen.tap(200, 420);
    else await page.locator('[data-note]').first().tap({ position: { x: 200, y: 40 } });
    await thread.waitFor();
    await page.waitForTimeout(900);
    check((await flying(page)) === 0 && (await whole(page)), `${mode}: landed`);
    await finger.drag([60, 500], [150, 503], { steps: 8, release: false });
    check((await flying(page)) === 1, `${mode}: the finger lifts it again`);
    await page.waitForTimeout(120);
    await finger.up();
    await page.waitForTimeout(700);
    check((await page.locator('[data-layer]').count()) === 1, `${mode}: still open`);
    check((await flying(page)) === 0 && (await whole(page)), `${mode}: settled`);
  }
});

test('motion: calm motion keeps everything on the ground', async ({ open }) => {
  const page = await open({ as: 'sam' });
  await settled(page);
  await page.evaluate(() => localStorage.setItem('yeti:prefs', JSON.stringify({ feedMode: 'deck', calmMotion: true })));
  await page.reload();
  await settled(page);
  await page.touchscreen.tap(200, 420);
  await page.locator('[data-layer]').waitFor();
  check((await flying(page)) === 0 && (await whole(page)), 'no copies');
  // The yeti holds one pose.
  await page.goto(page.url().replace(/\/yeti\/.*/, '/yeti/search?q=zzqq&as=sam'));
  await page.locator('[data-pose="search"] canvas[data-on]').waitFor();
  const look = () => page.locator('[data-pose="search"] canvas').evaluate((c: HTMLCanvasElement) => c.toDataURL());
  await page.waitForTimeout(400);
  const before = await look();
  await page.waitForTimeout(900);
  check((await look()) === before, 'he does not move');
});

test('motion: a pose plays from its start, however long its pictures take', async ({ open }) => {
  const page = await open({ as: 'sam' });
  await page.route('**/mascot/puzzled.webp', async (r: any) => {
    await new Promise((ok) => setTimeout(ok, 700));
    await r.continue();
  });
  await page.getByRole('button', { name: 'Discover' }).tap();
  // Counted from when the app was opened, the clip would be over before it arrives.
  await page.waitForTimeout(3200);
  await page.getByRole('searchbox').fill('zzqq');
  await page.locator('[data-pose="search"] canvas[data-on="puzzled"]').waitFor();
  await page.locator('[data-pose="search"] canvas[data-on="idle"]').waitFor();
});

test('motion: the marker of the tab bar ends under the last tab picked', async ({ open }) => {
  const page = await open({ as: 'sam' });
  await settled(page);
  for (const name of ['Activity', 'Discover', 'You']) {
    await page.getByRole('button', { name }).first().tap();
    await page.waitForTimeout(70);
  }
  await page.waitForTimeout(900);
  const off = await page.evaluate(() => {
    const tab = document.querySelector('nav [aria-current="page"]')!;
    const a = tab.getBoundingClientRect();
    const b = tab.parentElement!.firstElementChild!.getBoundingClientRect();
    return Math.max(Math.abs(a.left - b.left), Math.abs(a.right - b.right));
  });
  check(off < 1.5, `marker is off by ${off}px`);
});

test('motion: sounds are off until asked for', async ({ open }) => {
  const page = await open({ as: 'sam' });
  await page.addInitScript(() => {
    const w = window as any;
    w.heard = 0;
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (this: OscillatorNode, ...a: [number?]) {
      w.heard++;
      return start.apply(this, a);
    };
  });
  await page.goto(page.url().replace(/\/yeti\/.*/, '/yeti/settings?as=sam'));
  const heard = () => page.evaluate(() => (window as any).heard);
  await page.getByRole('radio', { name: 'Dark' }).tap();
  await page.waitForTimeout(200);
  check((await heard()) === 0, 'silent by default');
  await page.getByRole('switch', { name: 'Sounds' }).tap();
  await until(async () => (await heard()) > 0, 'a chime when they are turned on');
  await page.getByRole('switch', { name: 'Sounds' }).tap();
  await page.waitForTimeout(150);
  const n = await heard();
  await page.getByRole('radio', { name: 'Light' }).tap();
  await page.waitForTimeout(200);
  check((await heard()) === n, 'silent again');
});

test('motion: the yeti is glad about a first note, once, and leaves', async ({ open }) => {
  const page = await open();
  await page.getByRole('button', { name: 'Start' }).tap();
  await page.getByRole('button', { name: 'Follow all in Makers and menders' }).tap();
  await page.getByRole('button', { name: 'Continue' }).tap();
  await page.getByRole('button', { name: 'Skip for now' }).last().tap();
  await until(async () => (await page.locator('[data-layer]').count()) === 0, 'at the feed');
  const say = async (text: string) => {
    await page.getByRole('button', { name: 'New note' }).tap();
    await page.getByLabel('Note text').fill(text);
    await page.getByRole('button', { name: 'Post', exact: true }).tap();
    await page.locator('[data-shape]').getByText(text).first().waitFor();
  };
  await say('Hello from the hill.');
  await page.getByText('Your first note is out').waitFor();
  const him = page.locator('[data-shape] > [aria-hidden="true"] [data-pose="happy"]');
  await him.waitFor();
  await him.waitFor({ state: 'detached' });
  await say('And another one.');
  await page.waitForTimeout(700);
  check((await him.count()) === 0, 'only for the first');
});
