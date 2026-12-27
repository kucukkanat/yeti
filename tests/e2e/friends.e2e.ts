/* eslint-disable @typescript-eslint/no-explicit-any -- Playwright is installed globally, without types. */
import { wrapEvent } from 'nostr-tools/nip59';
import { finalizeEvent } from 'nostr-tools/pure';
import { CLIPS, type Clip } from '../../src/ui/mascot-clips.ts';
import { PEOPLE, type PersonId } from '../mock-relay/seed.ts';
import { check, test, until } from './harness.ts';

const now = () => Math.floor(Date.now() / 1000);
const dm = (from: PersonId, to: PersonId, content: string) =>
  wrapEvent({ kind: 14, created_at: now(), content, tags: [['p', PEOPLE[to].pubkey]] }, PEOPLE[from].sk, PEOPLE[to].pubkey);
/** Tests of clips that are not in the table yet have nothing to look at. */
const drawn = (...c: Clip[]) => c.every((x) => CLIPS[x]);
const settled = (page: any) => page.locator('[data-shape] [data-note]').first().waitFor().then(() => page.waitForTimeout(900));
const scene = (page: any, id: string) => page.locator(`[data-scene="${id}"]`);
/** He plays, and goes by himself. */
const passes = async (page: any, id: string, ...clips: Clip[]) => {
  await scene(page, id).waitFor();
  for (const c of clips) await scene(page, id).locator(`canvas[data-on="${c}"]`).waitFor();
  await scene(page, id).waitFor({ state: 'detached', timeout: 12000 });
};
const more = async (page: any, ...names: (string | RegExp)[]) => {
  await page.getByRole('button', { name: 'More' }).first().click();
  for (const name of names) await page.getByRole('button', { name, exact: typeof name === 'string' }).last().click();
};

test('friends: a note leaves as a paper plane, and is eaten when deleted', async ({ open }) => {
  if (!drawn('plane', 'eat')) return;
  const page = await open({ as: 'sam' });
  await settled(page);
  await page.getByRole('button', { name: 'New note' }).click();
  await page.getByLabel('Note text').fill('Up and away');
  await page.waitForTimeout(500);
  await page.getByRole('button', { name: 'Post', exact: true }).click();
  await passes(page, 'plane', 'plane');
  check((await page.locator('[data-shape] [data-note]').first().textContent()).includes('Up and away'), 'the note is there');
  await more(page, 'Delete note', 'Delete');
  await passes(page, 'eat', 'eat');
  await until(async () => (await page.getByText('Up and away').count()) === 0, 'gone');
});

test('friends: whoever is muted is pushed off the screen', async ({ open }) => {
  if (!drawn('push', 'topple')) return;
  const page = await open({ as: 'sam', mode: 'perched' });
  await settled(page);
  await more(page, /^Mute (?!this)/);
  await passes(page, 'mute', 'push', 'topple');
  await page.goto(page.url().replace(/\?.*/, '').replace(/\/$/, '') + `/p/${PEOPLE.noor.pubkey}`);
  await page.getByRole('heading', { name: 'Noor Haddad' }).waitFor();
  await page.waitForTimeout(600);
  await more(page, /^Mute/);
  await scene(page, 'mute').waitFor();
  await page.locator('[data-pose="sleep"]').waitFor();
  await until(async () => (await page.locator('[data-pose="sleep"]').evaluate((e: Element) => getComputedStyle(e).opacity)) === '0', 'the sleeper steps aside');
});

test('friends: the penguin brings a message, once, and leads to it', async ({ open, a }) => {
  if (!drawn('post')) return;
  const page = await open({ as: 'sam' });
  await settled(page);
  await page.waitForTimeout(2500);
  a.add(dm('mara', 'sam', 'The kettle is on'));
  const card = scene(page, 'post').getByRole('button', { name: /Mara Lindqvist[^]*The kettle is on/ });
  await card.waitFor();
  await scene(page, 'post').locator('canvas[data-on="post"]').waitFor();
  await card.click();
  await page.getByRole('textbox', { name: 'Message' }).waitFor();
  await scene(page, 'post').waitFor({ state: 'detached' });
  a.add(dm('mara', 'sam', 'And there is cake'));
  await page.locator('[data-bubble]').getByText('And there is cake').waitFor();
  await page.waitForTimeout(500);
  check((await scene(page, 'post').count()) === 0, 'not for the chat that is open');
});

test('friends: someone new has a little yeti, and a red carpet for the first follower', async ({ open, a }) => {
  if (!drawn('babyidle', 'babyup', 'babysteps', 'carpet')) return;
  const page = await open();
  await page.getByRole('button', { name: 'Start' }).click();
  await page.locator('canvas[data-on="babysteps"]').waitFor();
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await page.locator('section[aria-label="Your name"]').getByRole('button', { name: 'Skip for now' }).click();
  await page.getByText('Nobody here yet').waitFor();
  await page.locator('[data-pose="search"] canvas[data-on]').waitFor();
  check(await page.locator('[data-pose="search"] canvas').evaluate((c: HTMLElement) => c.style.transform === 'scale(1)' || c.style.transform === 'scale(1.000)'), 'the little one, as small as he gets');
  const me = await page.evaluate(() => JSON.parse(Object.entries(localStorage).find(([, v]) => String(v).includes('"accounts"'))![1] as string).active);
  await page.waitForTimeout(1500);
  a.add(finalizeEvent({ kind: 3, created_at: now(), content: '', tags: [['p', PEOPLE.june.pubkey], ['p', me]] }, PEOPLE.mara.sk));
  await scene(page, 'carpet').getByText('Your first follower').waitFor({ timeout: 12000 });
  await scene(page, 'carpet').locator('canvas[data-on="carpet"]').waitFor();
});

test('friends: the wardrobe locks what is not earned, and keeps what is chosen', async ({ open, shot }) => {
  const page = await open({ as: 'sam', path: '/settings/yeti' });
  const beanie = page.getByRole('radio', { name: /Beanie/ });
  await page.getByRole('radio', { name: /Beanie For your first note/ }).waitFor();
  await beanie.click();
  check((await beanie.getAttribute('aria-checked')) === 'true', 'chosen');
  if (CLIPS.idle_beanie) await page.locator('main canvas[data-on], canvas[data-on]').first().waitFor();
  await shot(page, 'wardrobe');
  await page.reload();
  await until(async () => (await beanie.getAttribute('aria-checked')) === 'true', 'kept');
  const other = await open();
  await other.getByRole('button', { name: 'Start' }).click();
  await other.getByRole('button', { name: 'Skip for now' }).waitFor();
  await other.goto(other.url().replace(/\/start.*/, '/settings/yeti'));
  await other.getByRole('radio', { name: /Beanie Write your first note/ }).click();
  await other.getByLabel('Note text').waitFor();
});

test('friends: the scarf has the colour of the account', async ({ open }) => {
  /** The part of the picture that is as red as his scarf is made. */
  const red = (page: any) =>
    page.locator('canvas[data-on="idle"], canvas[data-on="thumbsup"], canvas[data-on="puzzled"], canvas[data-on="sleep"]').first().evaluate((c: HTMLCanvasElement) => {
      const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i + 3]! > 200 && d[i]! > 140 && d[i]! > d[i + 1]! * 2 && d[i]! > d[i + 2]! * 2.5) n++;
      return n / (d.length / 4);
    });
  const guest = await open();
  await guest.locator('canvas[data-on]').waitFor();
  const before = await red(guest);
  check(before > 0.02, `red to begin with (${before})`);
  const page = await open({ as: 'sam', path: '/search' });
  await page.locator('canvas[data-on]').first().waitFor();
  const after = await red(page);
  check(after < before / 10, `in the own colour (${after})`);
});

test('friends: a broken link and no connection have their own company', async ({ open, a, b }) => {
  if (!drawn('grump', 'cable', 'power')) return;
  const page = await open({ as: 'sam', path: '/n/nonsense' });
  await page.getByText('This link is broken').waitFor();
  await page.locator('[data-pose="grump"] canvas[data-on="grump"]').waitFor();
  await a.stop();
  await b.stop();
  const none = await open({ as: 'sam' });
  await none.getByText('You are offline').waitFor({ timeout: 15000 });
  await none.locator('canvas[data-on="cable"]').waitFor();
  await none.evaluate(() => dispatchEvent(new Event('online')));
  await none.locator('canvas[data-on="power"]').first().waitFor();
  await a.start();
  await b.start();
});

test('friends: late at night he says so, once', async ({ open }) => {
  const page = await open({ as: 'sam' });
  await settled(page);
  await page.waitForTimeout(1500);
  /** Reading for 24 minutes from a quarter past eleven in the evening. */
  const read = () =>
    page.evaluate(() => {
      const start = new Date();
      start.setHours(23, 15, 0, 0);
      const real = Date.now;
      for (let m = 0; m <= 24; m += 2) {
        Date.now = () => start.getTime() + m * 60000;
        dispatchEvent(new WheelEvent('wheel'));
      }
      Date.now = real;
    });
  await read();
  await scene(page, 'night').getByText('It is late').click();
  await scene(page, 'night').waitFor({ state: 'detached' });
  await read();
  await page.waitForTimeout(600);
  check((await scene(page, 'night').count()) === 0, 'once');
});
