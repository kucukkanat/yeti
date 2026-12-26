import { finalizeEvent } from 'nostr-tools/pure';
import { PEOPLE } from '../mock-relay/seed.ts';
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
  await page.route('**/mascot/puzzled.avif*', async (r: any) => {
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

/** The time of a note in the feed: a plain link to its screen, without the wait for a second tap. */
const LINK = '[data-shape] [data-note] a[data-part="when"], [data-shape] [data-note] [data-part="when"] a';
const ready = async (page: any) => {
  await settled(page);
  await page.waitForTimeout(2200);
};

test('motion: opening a note again while it is still on its way back hides nothing', async ({ open }) => {
  for (const mode of ['deck', 'perched'] as const) {
    const page = await open({ as: 'sam', mode });
    await ready(page);
    await page.locator(LINK).first().evaluate((e: HTMLElement) => e.click());
    await page.waitForTimeout(900);
    for (const gap of [60, 150, 300]) {
      const layers = await page.evaluate(
        async ([sel, ms]: [string, number]) => {
          const wait = (t: number) => new Promise((r) => setTimeout(r, t));
          document.querySelector<HTMLElement>('[data-layer] button[aria-label="Back"]')!.click();
          await wait(ms);
          document.querySelector<HTMLElement>(sel)!.click();
          await wait(40);
          return document.querySelectorAll('[data-layer]').length;
        },
        [LINK, gap] as [string, number],
      );
      check(layers === 2, `${mode}, ${gap} ms: the old screen is still leaving (${layers})`);
      check((await flying(page)) <= 1, `${mode}, ${gap} ms: one flight at a time`);
      await page.waitForTimeout(900);
      check((await flying(page)) === 0 && (await whole(page)), `${mode}, ${gap} ms: all there on both screens`);
    }
    await page.getByRole('button', { name: 'Back' }).tap();
    await until(async () => (await page.locator('[data-layer]').count()) === 0, `${mode}: back at the feed`);
    check((await flying(page)) === 0 && (await whole(page)), `${mode}: face, name, time and words are back`);
  }
});

test('motion: whatever cuts a flight short, nothing stays hidden', async ({ open }) => {
  const page = await open({ as: 'sam' });
  await ready(page);
  const finger = await touch(page);
  const take = async () => {
    await page.locator(LINK).first().evaluate((e: HTMLElement) => e.click());
    await until(async () => (await flying(page)) === 1, 'in the air');
  };
  const home = async (how: string) => {
    await until(async () => (await page.locator('[data-layer]').count()) === 0, `${how}: the screen is gone`);
    await page.waitForTimeout(500);
    check((await flying(page)) === 0 && (await whole(page)), `${how}: all there`);
  };
  await take();
  await page.evaluate(() => history.back());
  await home('back');

  // Closed by something else while a finger holds the screen half way, and the finger goes on.
  await take();
  await page.waitForTimeout(700);
  await finger.drag([60, 500], [150, 503], { steps: 6, release: false });
  check((await flying(page)) === 1, 'held');
  await page.evaluate(() => history.back());
  await page.waitForTimeout(60);
  await finger.move(190, 503);
  await finger.up();
  await home('closed under the finger');

  // The other look, chosen on the way.
  await take();
  await page.evaluate(() => {
    history.back();
    setTimeout(() => document.querySelector<HTMLElement>('button[aria-label="Show as a list"]')!.click(), 60);
  });
  await home('mode switch');
});

test('motion: a touch in the last moment of a slide does not keep it from finishing', async ({ open }) => {
  const page = await open({ as: 'sam' });
  await ready(page);
  // The movement is over, the cleaning up is not.
  await page.evaluate(() => {
    const w = window as any;
    w.touches = 0;
    addEventListener('transitionend', (e) => {
      const layer = e.target as HTMLElement;
      if (!layer.matches?.('[data-layer]')) return;
      const at = { bubbles: true, isPrimary: true, pointerId: 77, pointerType: 'touch', clientX: 200, clientY: 500 };
      w.touches++;
      w.air = document.querySelectorAll('[data-layer] + [aria-hidden="true"]').length;
      layer.dispatchEvent(new PointerEvent('pointerdown', at));
      setTimeout(() => layer.dispatchEvent(new PointerEvent('pointerup', at)), 60);
    }, true);
  });
  // The moment lasts about one frame, so it can take a few tries to hit it.
  let hit = false;
  for (let i = 0; i < 8 && !hit; i++) {
    await page.evaluate(() => ((window as any).touches = 0));
    await page.locator(LINK).first().evaluate((e: HTMLElement) => e.click());
    await until(() => page.evaluate(() => (window as any).touches > 0), 'touched');
    hit = (await page.evaluate(() => (window as any).air)) === 1;
    await page.waitForTimeout(600);
    check((await flying(page)) === 0 && (await whole(page)), 'landed all the same');
    await page.goBack();
    await page.waitForTimeout(700);
    check((await flying(page)) === 0 && (await whole(page)), 'whole again after going back');
  }
  check(hit, 'touched before it had landed at least once');
});

test('motion: a clip that cannot be had stops him, and he tries again when connected', async ({ open }) => {
  const page = await open({ as: 'sam' });
  await settled(page);
  await page.addInitScript(() => {
    const w = window as any;
    w.frames = 0;
    // In the page itself: the service worker would answer before a route does.
    w.refused = 0;
    w.broken = true;
    const get = window.fetch.bind(window);
    window.fetch = (u, o) => (w.broken && String(u).includes('/mascot/idle.avif') ? (w.refused++, Promise.reject(new TypeError('Failed to fetch'))) : get(u, o));
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (f) => (w.frames++, raf(f));
  });
  await page.goto(page.url().replace(/\/yeti\/.*/, '/yeti/search?q=zzqq&as=sam'));
  await page.locator('[data-pose="search"] canvas[data-on="puzzled"]').waitFor();
  // Longer than the clip.
  await page.waitForTimeout(3800);
  const count = (): Promise<[number, number]> => page.evaluate(() => [(window as any).frames, (window as any).refused]);
  const [frames, asked] = await count();
  check(asked > 0, 'idle was asked for');
  await page.waitForTimeout(1000);
  const [later, refused] = await count();
  const drawn = later - frames;
  check(drawn < 5, `nothing is drawn any more (${drawn} frames in a second)`);
  check(refused === asked, 'and nothing asked for');
  await page.evaluate(() => {
    (window as any).broken = false;
    dispatchEvent(new Event('online'));
  });
  await page.locator('[data-pose="search"] canvas[data-on="idle"]').waitFor();
});

test('motion: a long conversation arrives with what fits, and the rest follows', async ({ open, a, world }) => {
  const root = world.notes['starter']!;
  const people = Object.values(PEOPLE);
  for (let i = 0; i < 50; i++)
    a.add(finalizeEvent({ kind: 1, created_at: Math.floor(Date.now() / 1000) - 400 + i, content: `Reply number ${i}.`, tags: [['e', root.id, a.url, 'root', root.pubkey], ['p', root.pubkey]] }, people[i % people.length]!.sk));
  const page = await open({ as: 'sam' });
  await ready(page);
  const replies = () => page.locator('[data-layer] [data-note]:not([data-hero])').count();
  const show = page.getByRole('button', { name: /^Show \d+ more replies$/ });
  await page.locator(LINK).first().evaluate((e: HTMLElement) => e.click());
  await show.waitFor({ state: 'attached' });
  check((await replies()) === 40, `the first part (${await replies()})`);
  await page.getByRole('button', { name: 'Back' }).tap();
  await page.waitForTimeout(900);
  // Everything is known now, so this is about how much is drawn before the screen moves.
  const early = await page.evaluate(async (sel: string) => {
    document.querySelector<HTMLElement>(sel)!.click();
    await new Promise((ok) => setTimeout(ok, 100));
    return document.querySelectorAll('[data-layer] [data-note]:not([data-hero])').length;
  }, LINK);
  check(early > 0 && early <= 8, `only what fits at first (${early})`);
  await show.waitFor({ state: 'attached' });
  check((await replies()) === 40, 'then the rest');
  await show.evaluate((e: HTMLElement) => e.click());
  await until(async () => (await replies()) > 50, 'and all of them when asked');
});

test('motion: a tap right after swiping back counts', async ({ open }) => {
  const page = await open({ as: 'sam' });
  await page.getByText('Sourdough update').first().waitFor();
  const finger = await touch(page);
  const tab = (name: string) => page.locator('nav').getByRole('button', { name: new RegExp(`^${name}`) });
  // It used to be lost about every other time: the browser took the swipe for a scroll that the tap should stop.
  for (let i = 0; i < 8; i++) {
    await tab('Activity').tap();
    await page.locator('main a, main button').filter({ hasText: /replied|mentioned|liked/ }).filter({ visible: true }).first().tap();
    await page.locator('section[aria-label="Note"]').waitFor();
    await page.waitForTimeout(600);
    await finger.drag([30, 420], [330, 430]);
    await until(async () => (await page.locator('section[aria-label][tabindex]').count()) === 0, 'back at the tabs');
    await tab('Discover').tap();
    await until(async () => (await tab('Discover').getAttribute('aria-current')) === 'page', `tap ${i + 1} counts`, 1500);
  }
});
