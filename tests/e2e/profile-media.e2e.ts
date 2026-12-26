import { finalizeEvent } from 'nostr-tools/pure';
import { npubEncode } from 'nostr-tools/nip19';
import { PEOPLE } from '../mock-relay/seed.ts';
import { BASE, check, test, until } from './harness.ts';

const now = () => Math.floor(Date.now() / 1000);
const videos = (page: { locator(s: string): { count(): Promise<number> } }) => page.locator('video[src]').count();

test('profile: only the videos near the screen load, and one that fails can be tried again', async ({ open, a }) => {
  const { sk, pubkey } = PEOPLE.noor;
  for (let i = 0; i < 24; i++) a.add(finalizeEvent({ kind: 1, created_at: now() - i * 60, content: `clip ${i} https://clips.example/${i}.mp4`, tags: [['imeta', `url https://clips.example/${i}.mp4`, 'm video/mp4', 'dim 2160.0x3840.0']] }, sk));
  const page = await open({ as: 'sam' });
  let asked = 0;
  await page.route('https://clips.example/**', (r: { request(): { method(): string }; fulfill(x: object): Promise<void> }) => {
    if (r.request().method() === 'GET') asked++;
    return r.fulfill({ body: 'not a video', contentType: 'video/mp4', headers: { 'access-control-allow-origin': '*' } });
  });
  await page.goto(`${BASE}/p/${npubEncode(pubkey)}`);
  await page.getByText('clip 0').first().waitFor();
  await page.getByText('This video did not load').first().waitFor();
  check((await page.locator('video').count()) > 15, 'the notes are there');
  check((await videos(page)) <= 4, `few load at once (${await videos(page)})`);
  const box = await page.locator('video').first().evaluate((v: HTMLElement) => v.offsetHeight / v.offsetWidth);
  check(box > 1.2, `upright videos are shown upright (${box})`);
  const before = asked;
  await page.getByRole('button', { name: 'Try again' }).first().click();
  await until(() => asked > before, 'it is asked for again');
});

test('profile: the picture opens full screen and closes with back', async ({ open, a }) => {
  const { sk, pubkey } = PEOPLE.noor;
  a.add(finalizeEvent({ kind: 0, created_at: now(), content: JSON.stringify({ name: 'Noor Haddad', picture: 'https://pics.example/noor.png' }), tags: [] }, sk));
  const page = await open({ as: 'sam' });
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  await page.route('https://pics.example/**', (r: { fulfill(x: object): Promise<void> }) => r.fulfill({ body: png, contentType: 'image/png' }));
  await page.goto(`${BASE}/p/${npubEncode(pubkey)}`);
  await page.locator('[data-avatar="photo"]').first().waitFor();
  await page.getByRole('button', { name: 'View the picture of Noor Haddad' }).click();
  const viewer = page.getByRole('dialog', { name: 'Picture' });
  await viewer.waitFor();
  await page.goBack();
  await viewer.waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'View the picture of Noor Haddad' }).waitFor();
});
