/* eslint-disable @typescript-eslint/no-explicit-any -- Playwright is installed globally, without types. */
import { readFileSync } from 'node:fs';
import { neventEncode } from 'nostr-tools/nip19';
import { PEOPLE } from '../mock-relay/seed.ts';
import { BASE, check, test, touch, until } from './harness.ts';

/** Whole journeys across features. Details of each screen are in the feature's own file. */
const picture = async (page: any) =>
  Buffer.from(
    await page.evaluate(() => {
      const c = Object.assign(document.createElement('canvas'), { width: 900, height: 600 });
      const g = c.getContext('2d')!;
      g.fillStyle = '#ffb35c';
      g.fillRect(0, 0, 900, 600);
      g.fillStyle = '#3b57d9';
      g.arc(450, 300, 180, 0, 7);
      g.fill();
      return c.toDataURL('image/png').split(',')[1]!;
    }),
    'base64',
  );
const starter = 'Sourdough update';
const tab = (page: any, name: string) => page.locator('nav').getByRole('button', { name: new RegExp(`^${name}`) });
const sheets = (page: any): Promise<number> => page.locator('section[aria-label][tabindex]').count();
const closed = (page: any) => until(async () => (await sheets(page)) === 0, 'back at the tabs');

test('journey: a new person posts a picture, is answered, finds someone and writes to them', async ({ open, shot, a }) => {
  const robin = await open();
  await robin.getByRole('button', { name: 'Start' }).tap();
  await robin.getByRole('button', { name: 'Follow everyone in Makers and menders' }).tap();
  await robin.getByText('You follow 5 people').waitFor();
  await robin.getByRole('button', { name: 'Continue' }).tap();
  await robin.getByLabel('Name', { exact: true }).fill('Robin');
  await robin.waitForTimeout(500);
  await robin.getByRole('button', { name: 'Done' }).tap();
  await closed(robin);
  await robin.locator('[data-note]').first().waitFor();
  await robin.waitForTimeout(600);
  await shot(robin, 'journey-first-feed');

  await robin.getByRole('button', { name: 'New note' }).tap();
  await robin.getByLabel('Note text').fill('First day here');
  const chooser = robin.waitForEvent('filechooser');
  await robin.getByRole('button', { name: 'Add pictures' }).tap();
  await (await chooser).setFiles([{ name: 'sun.png', mimeType: 'image/png', buffer: await picture(robin) }]);
  await robin.getByRole('textbox', { name: 'Describe this picture' }).fill('A blue sun');
  await robin.getByRole('button', { name: 'Post', exact: true }).tap();
  await until(() => a.received.some((e) => e.kind === 1 && e.content.startsWith('First day here')), 'the first note is sent');
  const note = a.received.find((e) => e.kind === 1 && e.content.startsWith('First day here'))!;
  check(note.tags.some((t) => t[0] === 'imeta' && t.includes('alt A blue sun')) && a.files.size === 1, 'the picture is stored and described');
  await robin.getByText('First day here').first().waitFor();
  await robin.getByRole('button', { name: 'Open picture: A blue sun' }).first().waitFor();
  await robin.waitForTimeout(900);
  await shot(robin, 'journey-first-post');

  const mara = await open({ as: 'mara', path: `/n/${neventEncode({ id: note.id, author: note.pubkey })}`, mode: 'perched' });
  await mara.getByText('First day here').waitFor();
  await mara.getByRole('textbox', { name: 'Your reply' }).fill('Welcome. Mind the ice.');
  await mara.getByRole('button', { name: 'Send reply' }).tap();
  await until(() => a.received.some((e) => e.content === 'Welcome. Mind the ice.'), 'the reply is sent');

  // The answer arrives by itself: a mark on the tab, a line in Activity, and the thread behind it.
  await tab(robin, 'Activity').tap();
  await robin.getByText('Welcome. Mind the ice.').waitFor();
  await robin.waitForTimeout(400);
  await shot(robin, 'journey-activity');
  await robin.getByText('Welcome. Mind the ice.').tap();
  await robin.locator('section[aria-label="Note"]').getByText('First day here').waitFor();
  await robin.waitForTimeout(700);
  await (await touch(robin)).drag([30, 420], [330, 430]);
  await closed(robin);

  await tab(robin, 'Discover').tap();
  await robin.getByRole('searchbox').fill('lena');
  await robin.getByRole('button', { name: 'Follow Lena Fischer' }).tap();
  await until(() => a.received.some((e) => e.kind === 3 && e.pubkey === note.pubkey && e.tags.some((t) => t[1] === PEOPLE.lena.pubkey)), 'Lena is followed');
  check(a.received.filter((e) => e.kind === 3 && e.pubkey === note.pubkey).at(-1)!.tags.filter((t) => t[0] === 'p').length === 6, 'and so is everyone from before');

  // From a face in the feed to a private message.
  await robin.goto(`${BASE}/p/${PEOPLE.mara.pubkey}`);
  await robin.getByRole('link', { name: 'Message' }).or(robin.getByRole('button', { name: 'Message' })).first().tap();
  await robin.getByRole('textbox', { name: 'Message' }).fill('What ice?');
  await robin.getByRole('button', { name: 'Send', exact: true }).tap();
  await robin.getByText('Sent', { exact: true }).waitFor();
  await mara.goto(`${BASE}/messages`);
  await mara.getByRole('link', { name: /request/i }).tap();
  await mara.locator('section[aria-label="Message requests"]').getByText('Robin').tap();
  await mara.getByText('What ice?').first().waitFor();
  await mara.getByRole('button', { name: 'Accept' }).tap();
  await mara.getByRole('textbox', { name: 'Message' }).fill('You will see.');
  await mara.getByRole('button', { name: 'Send', exact: true }).tap();
  await robin.getByText('You will see.').waitFor();
  check(!a.received.some((e) => e.kind !== 1059 && /What ice|You will see/.test(JSON.stringify(e))), 'the words travel sealed');
});

test('journey: written offline, restarted offline, sent once when back', async ({ open, shot, a, b }) => {
  const page = await open({ as: 'sam' });
  await page.getByText(starter).waitFor();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.waitForTimeout(1500);
  await page.context().setOffline(true);
  a.dropConnections();
  b.dropConnections();
  await page.reload();
  await page.getByText(starter).waitFor({ timeout: 3000 });
  await page.getByRole('button', { name: 'New note' }).tap();
  await page.getByLabel('Note text').fill('Written in a tunnel');
  await page.getByRole('button', { name: 'Post', exact: true }).tap();
  await page.getByText('Written in a tunnel').first().waitFor();
  await page.waitForTimeout(900);
  await shot(page, 'journey-queued');
  check(await page.evaluate(() => [...document.querySelectorAll<HTMLImageElement>('[data-avatar="yeti"] img')].filter((i) => i.getBoundingClientRect().top < innerHeight - 60 && i.getBoundingClientRect().bottom > 0).every((i) => i.naturalWidth > 0)), 'faces are there without a network');
  check(!a.received.some((e) => e.content === 'Written in a tunnel'), 'nothing left the phone');
  await page.reload();
  await page.getByText('Written in a tunnel').first().waitFor({ timeout: 3000 });
  await page.context().setOffline(false);
  await until(() => a.received.some((e) => e.content === 'Written in a tunnel'), 'sent when back online', 20000);
  await page.waitForTimeout(1500);
  check(new Set([...a.received, ...b.received].filter((e) => e.content === 'Written in a tunnel').map((e) => e.id)).size === 1, 'as one note');
  await until(async () => (await page.getByText('Sending', { exact: true }).count()) === 0, 'no longer waiting');
});

test('journey: a good neighbour on a shared address', async ({ open }) => {
  const page = await open({ as: 'sam' });
  await page.getByText(starter).waitFor();
  const found = await page.evaluate(async () => {
    await caches.open('someone-elses');
    localStorage.setItem('theirs', '1');
    const reg = await navigator.serviceWorker.ready;
    return { scope: new URL(reg.scope).pathname, caches: await caches.keys(), dbs: (await indexedDB.databases()).map((d) => d.name!), keys: Object.keys(localStorage) };
  });
  check(found.scope === '/yeti/', `scope ${found.scope}`);
  const mine = [...found.caches, ...found.dbs, ...found.keys].filter((n) => n !== 'someone-elses' && n !== 'theirs');
  check(mine.length > 3 && mine.every((n) => n.startsWith('yeti')), `names: ${mine.join(', ')}`);
  await tab(page, 'You').tap();
  await page.getByText('Settings', { exact: true }).tap();
  await page.getByText('Sign out', { exact: true }).tap();
  await page.locator('section[aria-label="Sign out"]').getByRole('button', { name: 'Sign out', exact: true }).tap();
  await page.getByRole('button', { name: 'Start' }).waitFor();
  check(await page.evaluate(async () => (await caches.has('someone-elses')) && localStorage.getItem('theirs') === '1'), 'other pages keep their things');
  // Every link leads into our folder, and the page for unknown addresses is the app itself.
  const dist = process.env['E2E_DIST'] ?? 'dist-mock';
  check(readFileSync(`${dist}/404.html`, 'utf8') === readFileSync(`${dist}/index.html`, 'utf8'), '404 page');
});

test('journey: desktop at 1280 with a keyboard', async ({ open, shot }) => {
  for (const mode of ['deck', 'perched'] as const) {
    const page = await open({ as: 'sam', desktop: true, mode });
    await page.getByText(starter).waitFor();
    await page.waitForTimeout(600);
    await shot(page, `desktop-home-${mode}`);
    const out = await page.locator('a[href]').evaluateAll((all: HTMLAnchorElement[]) => all.map((x) => x.getAttribute('href')!).filter((h) => h.startsWith('/') && !h.startsWith('/yeti/')));
    check(!out.length, `links outside the app: ${out.join()}`);
    await page.getByRole('button', { name: 'New note' }).click();
    await page.waitForTimeout(600);
    await page.keyboard.type('Typed at a desk');
    check((await page.getByLabel('Note text').inputValue()) === 'Typed at a desk', 'the composer has the focus');
    await shot(page, `desktop-compose-${mode}`);
    await page.keyboard.press('Escape');
    await closed(page);
    await tab(page, 'Messages').click();
    await page.getByRole('link', { name: /^Mara Lindqvist/ }).click();
    await page.getByRole('textbox', { name: 'Message' }).fill(`From a real keyboard, ${mode}`);
    await page.keyboard.press('Enter');
    await page.locator('[data-bubble]', { hasText: `From a real keyboard, ${mode}` }).waitFor();
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing sticks out');
  }
});
