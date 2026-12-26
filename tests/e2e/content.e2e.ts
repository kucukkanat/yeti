import { naddrEncode } from 'nostr-tools/nip19';
import { finalizeEvent } from 'nostr-tools/pure';
import { PEOPLE, type PersonId } from '../mock-relay/seed.ts';
import { check, test, until } from './harness.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Newer than everything in the sample world, and in this order. */
const say = (by: PersonId, n: number, content: string, tags: string[][] = [], kind = 1) => finalizeEvent({ kind, created_at: Math.floor(Date.now() / 1000) - 20 - n, content, tags }, PEOPLE[by].sk);

test('content: what real notes bring along, in both looks', async ({ open, a, shot }) => {
  const pic = (name: string) => `${a.url.replace('ws', 'http')}/media/${name}.svg`;
  const article = say('tobi', 900, '# Raw *markdown*', [['d', 'cupboard'], ['title', 'A relay in a cupboard'], ['summary', 'Warm, dark and mostly quiet']], 30023);
  const at = naddrEncode({ kind: 30023, pubkey: article.pubkey, identifier: 'cupboard' });
  const id = 'e'.repeat(64);
  const events = [
    article,
    say('mara', 0, `Six from the hill ${['allotment', 'mug', 'loaf'].map(pic).join(' ')} ${['allotment', 'mug', 'loaf', 'mug'].map((x, i) => `${pic(x)}#${i}`).join(' ')}`),
    say('tobi', 1, `I wrote it down nostr:${at}`),
    say('june', 2, `The end of the book: ${pic('mug')}`, [['content-warning', 'spoiler']]),
    say('rafa', 3, `Fresh loaf #bread #baking #sourdough #morning #ovens #flour`),
    say('mara', 4, 'Hello :wave: :gone:', [['emoji', 'wave', pic('mug')], ['emoji', 'gone', 'http://localhost:59999/x.png']]),
    say('june', 5, 'שלום לכולם, בוקר טוב'),
    say('rafa', 6, `${'a1b2c3d4'.repeat(60)} is my invoice`),
    say('tobi', 7, '{"cpu":12,"mem":[1,2]}'),
    say('tobi', 8, 'The cupboard is open again, please wipe your feet before you come in'),
    say('tobi', 9, 'The cupboard is open again, please wipe your feet before you come in'),
    say('mara', 10, '', [['e', id]], 6),
  ];
  for (const e of events) a.add(e);
  const page: any = await open({ as: 'sam', mode: 'perched' });
  const row = (n: number) => page.locator(`[data-note="${events[n]!.id}"]`);
  await row(1).waitFor();
  check(await row(1).getByText('+2', { exact: true }).isVisible(), 'five pictures and a count');
  await row(2).getByText('A relay in a cupboard').waitFor();
  check((await row(2).getByRole('link', { name: /cupboard/ }).getAttribute('href')).startsWith('https://njump.me/naddr1'), 'an article opens on the web');
  await row(3).scrollIntoViewIfNeeded();
  check((await row(3).locator('img[src*="mug"]').count()) === 0 && !(await row(3).textContent()).includes('The end'), 'nothing of a covered note is shown or loaded');
  await row(3).getByRole('button', { name: 'Show it' }).tap();
  await row(3).getByText('The end of the book').waitFor();
  await row(4).scrollIntoViewIfNeeded();
  check((await row(4).locator('[data-topics] a').count()) === 3, 'a few topics');
  await row(4).getByRole('button', { name: 'Show 3 more topics' }).tap();
  check((await row(4).locator('[data-topics] a').count()) === 6, 'all topics');
  await row(5).scrollIntoViewIfNeeded();
  await until(async () => (await row(5).locator('img[alt=":wave:"]').count()) === 1 && (await row(5).textContent()).includes(':gone:'), 'custom emoji, or its code');
  await row(6).scrollIntoViewIfNeeded();
  check((await row(6).locator('[dir="rtl"]').count()) === 1, 'right to left');
  await row(7).scrollIntoViewIfNeeded();
  check((await row(7).locator('[data-part="text"]').textContent()).length < 60, 'encoded data is cut');
  await row(9).scrollIntoViewIfNeeded();
  check((await row(8).count()) + (await row(10).count()) === 0, 'no data for programs, no repeats');
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing is wider than the screen');
  await shot(page, 'content-perched');

  const deck: any = await open({ as: 'sam', mode: 'deck' });
  const card = (n: number) => deck.locator(`[data-note="${events[n]!.id}"]`);
  await card(1).waitFor();
  const step = () => deck.locator('main [data-scroller]').evaluate((e: HTMLElement) => e.scrollBy({ top: e.querySelector<HTMLElement>('[data-slot]')!.offsetHeight, behavior: 'instant' }));
  await shot(deck, 'content-deck-pictures');
  await step();
  await step();
  await card(3).getByRole('button', { name: 'Show it' }).waitFor();
  check((await card(3).locator('img[src*="mug"]').count()) === 0, 'the picture stays covered on a card');
  await deck.waitForTimeout(300);
  await card(3).getByRole('button', { name: 'Show it' }).tap();
  await card(3).locator('img[src*="mug"]').waitFor();
  await shot(deck, 'content-deck-shown');
});
