import { generateSecretKey } from 'nostr-tools/pure';
import { npubEncode } from 'nostr-tools/nip19';
import { MockSigner } from '../mock-relay/signer.ts';
import { PEOPLE } from '../mock-relay/seed.ts';
import { BASE, check, test } from './harness.ts';

test('words: a reply being written survives a reload, with the person it answers', async ({ open, world }) => {
  const page = await open({ as: 'sam' });
  await page.getByRole('button', { name: 'You', exact: true }).waitFor();
  await page.waitForTimeout(1200);
  await page.goto(`${BASE}/n/${world.notes['snow']!.id}`);
  const box = page.getByLabel('Your reply');
  await page.locator(`article[data-note="${world.notes['r3']!.id}"]`).getByText('Reply', { exact: true }).click();
  await box.fill('half a thought');
  await page.waitForTimeout(900);
  await page.reload();
  await box.waitFor();
  await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('[aria-label="Your reply"]')?.value === 'half a thought');
  await page.locator('[data-chip]').getByText('Otto').waitFor();
  await page.getByRole('button', { name: 'Send reply' }).click();
  await page.locator('[data-part="bubble"]').getByText('half a thought').waitFor();
  await page.waitForTimeout(900);
  await page.reload();
  await box.waitFor();
  await page.waitForTimeout(700);
  check((await box.inputValue()) === '', 'a sent reply leaves no draft');
});

test('words: nothing is lost while a remote signer sleeps', async ({ open, a, world }) => {
  const signer = new MockSigner(a, PEOPLE.sam.sk, generateSecretKey());
  const page = await open({ path: '/sign-in' });
  await page.locator('textarea, input').first().fill(signer.link);
  await page.getByRole('button', { name: /^(Sign in|Continue|Connect)/ }).first().click();
  await page.getByRole('button', { name: 'You', exact: true }).waitFor({ timeout: 15000 });
  await page.waitForTimeout(1200);
  signer.silent = true;
  await page.goto(`${BASE}/n/${world.notes['snow']!.id}`);
  await page.getByLabel('Your reply').fill('my careful words');
  await page.getByRole('button', { name: 'Send reply' }).click();
  await page.getByText('Waiting for your signer').waitFor();
  await page.reload();
  await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('[aria-label="Your reply"]')?.value === 'my careful words');
  await page.goto(`${BASE}/`);
  await page.getByRole('button', { name: 'New note' }).click();
  await page.getByLabel('Note text').fill('composer words');
  await page.getByRole('button', { name: 'Post', exact: true }).click();
  await page.getByText('Waiting for your signer').waitFor();
  await page.goto(`${BASE}/compose`);
  await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('[aria-label="Note text"]')?.value === 'composer words');
  signer.stop();
});

test('words: bare ids, ids of the other kind and names with a domain open', async ({ open, world }) => {
  const page = await open({ as: 'sam' });
  await page.getByRole('button', { name: 'You', exact: true }).waitFor();
  await page.waitForTimeout(1200);
  const snow = world.notes['snow']!;
  await page.route('https://hill.example/.well-known/nostr.json*', (r: { fulfill(x: object): Promise<void> }) => r.fulfill({ json: { names: { mara: PEOPLE.mara.pubkey } }, headers: { 'access-control-allow-origin': '*' } }));
  await page.goto(`${BASE}/n/${snow.id}`);
  await page.locator(`article[data-hero="note"][data-note="${snow.id}"]`).waitFor();
  for (const path of [`/n/${npubEncode(PEOPLE.mara.pubkey)}`, '/p/mara@hill.example']) {
    await page.goto(BASE + path);
    await page.getByRole('button', { name: /^Follow(ing)? Mara/ }).first().waitFor();
  }
});

test('words: a visitor is offered an account wherever one is needed', async ({ open, world }) => {
  const page = await open({ path: `/n/${world.notes['snow']!.id}` });
  for (const name of [/^Reply,/, /^Like,/]) {
    await page.getByRole('button', { name }).first().click();
    await page.getByRole('button', { name: 'Join' }).waitFor();
    await page.waitForTimeout(200);
  }
  await page.goto(`${BASE}/messages/${npubEncode(PEOPLE.mara.pubkey)}`);
  await page.getByText('Messages need an account').waitFor();
  await page.getByRole('button', { name: 'Join' }).click();
  await page.getByRole('button', { name: 'Start' }).waitFor();
});

test('words: deleting a note from its own screen goes back', async ({ open, world }) => {
  const page = await open({ as: 'mara' });
  await page.getByRole('button', { name: 'You', exact: true }).waitFor();
  await page.waitForTimeout(1200);
  await page.goto(`${BASE}/n/${world.notes['snow']!.id}`);
  await page.getByRole('button', { name: 'More' }).first().click();
  await page.getByRole('button', { name: /Delete note/ }).click();
  await page.locator('section[aria-label="Delete this note"]').getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByLabel('Your reply').waitFor({ state: 'detached', timeout: 5000 });
});
