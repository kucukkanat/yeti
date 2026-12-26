import { mkdirSync } from 'node:fs';
import { neventEncode } from 'nostr-tools/nip19';
import { finalizeEvent } from 'nostr-tools/pure';
import { LATER, PEOPLE, signLater, type PersonId } from '../mock-relay/seed.ts';
import { BASE, check, SHOTS, test, touch, until } from './harness.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
const SCROLLER = 'main [data-scroller]';
const starter = 'Sourdough update';
const say = (by: PersonId, content: string, tags: string[][] = [], ago = 0) => finalizeEvent({ kind: 1, created_at: Math.floor(Date.now() / 1000) - ago, content, tags }, PEOPLE[by].sk);
const top = (page: any): Promise<number> => page.locator(SCROLLER).evaluate((e: HTMLElement) => e.scrollTop);
/** Text of the card that fills the screen, or of the first row below the header. */
const reading = (page: any): Promise<string> =>
  page.evaluate(() => {
    const deck = document.querySelector('[data-shape="deck"]');
    const down = document.querySelector('main [data-scroller]')!.scrollTop > 50;
    const probe = document.elementsFromPoint(200, deck ? 300 : down ? 110 : 200).find((e) => e.closest('[data-note]'));
    return probe?.closest('[data-note]')?.querySelector('[data-part="text"]')?.textContent ?? '';
  });
const settled = async (page: any) => {
  await page.getByText(starter).waitFor();
  await page.waitForTimeout(500);
};
/** Frames of an interaction, to look at afterwards. */
const film = async (page: any, name: string, frames = 6, gap = 45) => {
  mkdirSync(`${SHOTS}/motion`, { recursive: true });
  for (let i = 0; i < frames; i++) {
    await page.screenshot({ path: `${SHOTS}/motion/${name}-${i}.png` });
    await page.waitForTimeout(gap);
  }
};

test('feed: switching looks keeps the place, both ways and mid-flight', async ({ open }) => {
  const page = await open({ as: 'sam' });
  await settled(page);
  await page.locator(SCROLLER).evaluate((e: HTMLElement) => e.scrollTo({ top: e.querySelector<HTMLElement>('[data-slot]')!.offsetHeight * 3, behavior: 'instant' }));
  await page.waitForTimeout(300);
  const before = await reading(page);
  check(before.includes('11 minutes of downtime'), `fourth note (${before})`);
  await page.getByRole('button', { name: 'Show as a list' }).click();
  await film(page, 'switch-to-list');
  await page.waitForTimeout(600);
  check((await reading(page)) === before, `list shows the same note (${await reading(page)})`);
  check((await page.locator('[data-note]').count()) < 14, 'only rows near the screen exist');
  await page.getByRole('button', { name: 'Show one at a time' }).filter({ visible: true }).click();
  await page.waitForTimeout(700);
  check((await reading(page)) === before, 'card shows the same note');
  // Three switches in quick succession end in the right look at the right place.
  await page.getByRole('button', { name: 'Show as a list' }).click();
  await page.waitForTimeout(60);
  await page.getByRole('button', { name: 'Show one at a time' }).filter({ visible: true }).click();
  await page.waitForTimeout(60);
  await page.getByRole('button', { name: 'Show as a list' }).click();
  await page.waitForTimeout(900);
  check((await reading(page)) === before, 'place survives quick switching');
  const left = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-part="text"], [data-part="avatar"], [data-part="header"]')].filter((e) => e.style.transform || e.style.opacity).length);
  check(left === 0, 'nothing is left half way');
});

test('feed: new notes wait, then come in on top, in both looks', async ({ open, a, b }) => {
  for (const mode of ['deck', 'perched'] as const) {
    const page = await open({ as: 'sam', mode });
    await settled(page);
    await page.locator(SCROLLER).evaluate((e: HTMLElement) => e.scrollTo({ top: 1388, behavior: 'instant' }));
    await page.waitForTimeout(300);
    const [at, before] = [await top(page), await reading(page)];
    a.add(signLater(['tobi', `${LATER[0]![1]} ${mode}`]));
    b.add(signLater(['ines', `${LATER[1]![1]} ${mode}`]));
    await page.getByRole('button', { name: '2 new', exact: true }).filter({ visible: true }).waitFor();
    check((await top(page)) === at && (await reading(page)) === before, `${mode}: nothing moved`);
    await page.getByRole('button', { name: '2 new', exact: true }).filter({ visible: true }).click();
    await until(async () => (await top(page)) === 0, `${mode}: at the top`);
    await page.waitForTimeout(500);
    check(await page.getByText(`${LATER[0]![1]} ${mode}`).first().isVisible(), `${mode}: new notes are there`);
  }
});

test('feed: pull to refresh shows what is new and springs back', async ({ open, a }) => {
  for (const mode of ['deck', 'perched'] as const) {
    const page = await open({ as: 'sam', mode });
    await settled(page);
    const t = await touch(page);
    a.add(say('mara', `Pulled in, ${mode}`));
    await page.getByRole('button', { name: '1 new', exact: true }).filter({ visible: true }).waitFor();
    await t.drag([200, 300], [200, 540], { release: false });
    await film(page, `pull-${mode}`, 1);
    await t.up();
    await page.waitForTimeout(500);
    check(!(await reading(page)).includes(`Pulled in, ${mode}`), `${mode}: the note waits until he has found it`);
    await film(page, `ping-${mode}`, 5, 60);
    await page.getByRole('status').filter({ hasText: '1 new' }).waitFor();
    await page.waitForTimeout(2200);
    check((await reading(page)).includes(`Pulled in, ${mode}`), `${mode}: newest note on top (${await reading(page)})`);
    const y = await page.locator(`${SCROLLER} > div`).evaluate((e: HTMLElement) => e.getBoundingClientRect().top);
    check(Math.abs(y) < 1, `${mode}: back at rest (${y})`);
    const feet = await page.locator(`${SCROLLER} [data-pose]`).first().evaluate((e: HTMLElement) => e.getBoundingClientRect().bottom);
    check(feet < 1, `${mode}: the yeti is out of sight again (${feet})`);
  }
});

test('feed: a pull without news says so, and news do not depend on the yeti', async ({ open, a }) => {
  for (const mode of ['deck', 'perched'] as const) {
    const page = await open({ as: 'sam', mode });
    await settled(page);
    const t = await touch(page);
    await t.drag([200, 300], [200, 540]);
    await page.getByRole('status').filter({ hasText: 'Nothing new yet' }).waitFor();
    await page.waitForTimeout(2200);
    check((await reading(page)).includes(starter), `${mode}: the same note is on top`);

    const bare = await open({ as: 'sam', mode });
    await bare.route('**/mascot/*.avif*', (r: any) => r.abort());
    await settled(bare);
    const note = say('mara', `No book today, ${mode}`);
    a.add(note);
    await bare.getByRole('button', { name: '1 new', exact: true }).filter({ visible: true }).waitFor();
    const f = await touch(bare);
    await f.drag([200, 300], [200, 540]);
    await bare.getByRole('status').filter({ hasText: '1 new' }).waitFor();
    await bare.waitForTimeout(2200);
    check((await reading(bare)).includes(`No book today, ${mode}`), `${mode}: the note came without him`);
    a.events.delete(note.id);
  }
});

test('feed: double tap likes, long press offers actions, a tap opens', async ({ open, a, world }) => {
  const page = await open({ as: 'sam' });
  await settled(page);
  const t = await touch(page);
  const likes = () => a.received.filter((e) => e.kind === 7 && e.tags.some((x) => x[1] === world.notes['starter']!.id)).length;
  await t.down(200, 420);
  await t.up();
  await page.waitForTimeout(70);
  await t.down(200, 420);
  await t.up();
  await film(page, 'like', 5);
  await until(() => likes() === 1, 'like sent');
  await page.getByRole('button', { name: 'Like, 4' }).first().waitFor();
  check((await page.locator('section[aria-label="Note"]').count()) === 0, 'did not open');

  await t.down(200, 420);
  await page.getByRole('menu').waitFor();
  await film(page, 'fan', 5);
  await t.up();
  await page.waitForTimeout(300);
  check((await page.getByRole('menuitem').count()) === 4, 'stays open after lifting');
  await page.keyboard.press('Escape');
  await until(async () => (await page.getByRole('menu').count()) === 0, 'fan closes');

  // Slide onto an action without lifting.
  await t.down(200, 420);
  await page.getByRole('menu').waitFor();
  await page.waitForTimeout(500);
  const box = await page.getByRole('menuitem', { name: 'Unlike' }).boundingBox();
  await t.move(200, 400);
  await t.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(120);
  await t.up();
  await page.getByRole('button', { name: 'Like, 3' }).first().waitFor();
  await until(async () => (await page.getByRole('menu').count()) === 0, 'fan closed');

  await t.down(200, 420);
  await t.up();
  await page.locator('section[aria-label="Note"]').waitFor();
});

test('feed: a post folds up and lands, a delete closes the gap', async ({ open, a }) => {
  for (const mode of ['deck', 'perched'] as const) {
    const page = await open({ as: 'sam', mode });
    await settled(page);
    const words = `Paper plane, ${mode}`;
    await page.getByRole('button', { name: 'New note' }).click();
    await page.waitForTimeout(500);
    await page.getByLabel('Note text').fill(words);
    await page.getByRole('button', { name: 'Post', exact: true }).click();
    await film(page, `post-${mode}`, 7);
    await page.waitForTimeout(700);
    check((await reading(page)).includes(words), `${mode}: on top of the feed`);
    await until(() => a.received.some((e) => e.content === words), 'sent');
    await page.getByRole('button', { name: 'More' }).first().click();
    await page.getByRole('button', { name: 'Delete note' }).click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await film(page, `delete-${mode}`, 6);
    await until(async () => (await page.getByText(words).count()) === 0, `${mode}: gone`);
    await page.waitForTimeout(600);
    check((await reading(page)).includes(starter), `${mode}: the next note took its place (${await reading(page)})`);
    await until(() => a.received.some((e) => e.kind === 5), 'delete sent');
  }
});

test('feed: drafts, mentions and quotes', async ({ open, a, world }) => {
  const page = await open({ as: 'sam' });
  await settled(page);
  await page.getByRole('button', { name: 'New note' }).click();
  await page.waitForTimeout(500);
  const text = page.getByLabel('Note text');
  await text.pressSequentially('Bread with @raf');
  await page.getByRole('option', { name: 'Rafael Costa' }).click();
  check((await text.inputValue()) === 'Bread with @Rafael Costa ', 'name is filled in');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.getByText('Draft saved').waitFor();
  await page.reload();
  await settled(page);
  await page.getByRole('button', { name: 'New note' }).click();
  await until(async () => (await text.inputValue()).startsWith('Bread with @Rafael'), 'draft is back after a reload');
  await text.press('End');
  await text.pressSequentially('at eight');
  await page.getByRole('button', { name: 'Post', exact: true }).click();
  await until(() => a.received.some((e) => /^Bread with nostr:nprofile1\w+ at eight$/.test(e.content) && e.tags.some((t) => t[0] === 'p' && t[1] === PEOPLE.rafa.pubkey)), 'mention is tagged');
  await page.waitForTimeout(700);
  await page.getByRole('button', { name: 'New note' }).click();
  await page.waitForTimeout(700);
  check((await text.inputValue()) === '', 'a sent note leaves no draft');
  await page.goBack();

  const snow = world.notes['snow']!;
  await page.goto(`${BASE}/compose?quote=${neventEncode({ id: snow.id, author: snow.pubkey })}`);
  await page.getByText('The leeks are fine').last().waitFor();
  await text.fill('That door');
  await page.getByRole('button', { name: 'Post', exact: true }).click();
  await until(() => a.received.some((e) => e.content.startsWith('That door\nnostr:nevent1') && e.tags.some((t) => t[0] === 'q' && t[1] === snow.id)), 'quote is tagged');
});

test('feed: a note nobody accepts goes back into the composer', async ({ open, a, b, shot }) => {
  a.options.refuse = b.options.refuse = (e) => (e.kind === 1 ? 'blocked: not today' : null);
  const page = await open({ as: 'sam' });
  await settled(page);
  await page.getByRole('button', { name: 'New note' }).click();
  await page.waitForTimeout(500);
  await page.getByLabel('Note text').fill('Please take this');
  await page.getByRole('button', { name: 'Post', exact: true }).click();
  // For a moment the composer that folded away and the new one are both there.
  await until(async () => (await page.getByLabel('Note text').last().inputValue()) === 'Please take this' && (await page.getByLabel('Note text').count()) === 1, 'text is back');
  await page.getByText('No server accepted this note').waitFor();
  await page.waitForTimeout(500);
  await shot(page, 'feed-refused');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.waitForTimeout(600);
  check((await page.locator('[data-note]').getByText('Please take this').count()) === 0, 'and out of the feed');
});

test('thread: reply to a reply, opened in the middle', async ({ open, a, world, shot }) => {
  const page = await open({ as: 'sam' });
  await settled(page);
  const mid = world.notes['r4']!;
  await page.goto(`${BASE}/n/${neventEncode({ id: mid.id, author: mid.pubkey })}`);
  const NOTE = page.locator('section[aria-label="Note"]');
  await NOTE.getByText('Send me a photo').waitFor();
  await page.waitForTimeout(800);
  const focus = await NOTE.getByText('sheared clean off').boundingBox();
  check(focus.y > 60 && focus.y < 330, `the opened note is at the top (${focus.y})`);
  await NOTE.getByRole('button', { name: 'Reply', exact: true }).last().click();
  await NOTE.getByLabel('Your reply').fill('With a two euro one');
  await NOTE.getByRole('button', { name: 'Send reply' }).click();
  await film(page, 'reply', 6);
  const parent = world.notes['r5']!;
  await until(() => a.received.some((e) => e.content === 'With a two euro one' && e.tags.some((t) => t[3] === 'reply' && t[1] === parent.id) && e.tags.some((t) => t[3] === 'root' && t[1] === world.notes['snow']!.id)), 'reply is threaded');
  await page.waitForTimeout(500);
  await shot(page, 'thread-middle');
  await NOTE.locator('[data-scroller], div').first().waitFor();
});

test('activity: groups, counts and clears', async ({ open, a, world }) => {
  const page = await open({ as: 'sam' });
  await settled(page);
  await page.waitForTimeout(600);
  const mine = world.notes['r9']!;
  a.add(say('tobi', 'The cat accepts.', [['e', world.notes['cat']!.id, '', 'root'], ['e', mine.id, '', 'reply'], ['p', mine.pubkey]], -2));
  await page.getByRole('button', { name: 'Activity, 1 new' }).click();
  await page.getByRole('heading', { name: 'New', exact: true }).waitFor();
  await page.getByText('liked your reply').waitFor();
  await until(async () => (await page.getByRole('button', { name: 'Activity', exact: true }).count()) === 1, 'badge is cleared');
  await page.getByRole('link', { name: /The cat accepts/ }).click();
  await page.locator('section[aria-label="Note"]').getByText('The cat accepts.').first().waitFor();
});

test('feed: long lists page in and stay still while rows are measured', async ({ open }) => {
  const page = await open({ as: 'sam', mode: 'perched' });
  await settled(page);
  const t = await touch(page);
  for (let i = 0; i < 14; i++) await t.drag([200, 700], [200, 180], { steps: 5, ms: 8 });
  // The fling has to be over, or its last pixels are counted as a jump.
  for (let last = -1, still = 0; still < 4; ) {
    await page.waitForTimeout(100);
    const y = await top(page);
    still = y === last ? still + 1 : 0;
    last = y;
  }
  check((await top(page)) > 3000, 'scrolled far');
  // Back up by hand: every step moves the rows exactly as far as the finger.
  for (let i = 0; i < 12; i++) {
    const [y, text] = await page.evaluate(() => {
      const e = document.elementsFromPoint(200, 300).find((x) => x.closest('[data-note]'))!.closest('[data-note]')!;
      return [e.getBoundingClientRect().top, e.getAttribute('data-note')];
    });
    await page.locator(SCROLLER).evaluate((e: HTMLElement) => (e.scrollTop -= 240));
    await page.waitForTimeout(220);
    const now = await page.locator(`[data-note="${text}"]`).evaluate((e: HTMLElement) => e.getBoundingClientRect().top);
    check(Math.abs(now - y - 240) < 2, `step ${i} moved by ${now - y}`);
  }
  for (let i = 0; i < 40; i++) await page.locator(SCROLLER).evaluate((e: HTMLElement) => (e.scrollTop += 4000)).then(() => page.waitForTimeout(60));
  await page.getByText('That is everything').waitFor();
});

test('feed: calm motion ends in the same places', async ({ open }) => {
  const page = await open({ as: 'sam' });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await settled(page);
  await page.getByRole('button', { name: 'Show as a list' }).click();
  await page.waitForTimeout(200);
  // The first press picks the note on screen, the next ones go on from there.
  for (let i = 0; i < 4; i++) await page.keyboard.press('j');
  await page.waitForTimeout(300);
  check((await reading(page)).includes('11 minutes'), 'flew to the note');
  await page.getByRole('button', { name: 'Like, 3' }).first().click();
  check((await page.locator('body > canvas').count()) === 0, 'no particles');
});

test('feed: empty and offline', async ({ open, shot, a, b }) => {
  const page = await open({ as: 'noor', mode: 'perched' });
  await page.getByText('Forty thousand of them').waitFor();
  await page.waitForTimeout(500);
  await shot(page, 'feed-one-person');
  await a.stop();
  await b.stop();
  const none = await open({ as: 'sam' });
  await none.getByText('You are offline').waitFor({ timeout: 15000 });
  await shot(none, 'feed-offline-empty');
  await a.start();
  await b.start();
});
