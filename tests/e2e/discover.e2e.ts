/* eslint-disable @typescript-eslint/no-explicit-any -- Playwright is installed globally, without types. */
import { finalizeEvent } from 'nostr-tools/pure';
import { npubEncode, noteEncode, nsecEncode } from 'nostr-tools/nip19';
import { PEOPLE } from '../mock-relay/seed.ts';
import { check, test, until } from './harness.ts';

const pk = (id: keyof typeof PEOPLE) => PEOPLE[id].pubkey;
const contacts = (r: { received: { kind: number; tags: string[][] }[] }) => r.received.filter((e) => e.kind === 3).at(-1)?.tags.flatMap((t) => (t[0] === 'p' ? [t[1]] : [])) ?? [];
const field = (page: any) => page.getByRole('searchbox').last();

for (const [mode, dark] of [['deck', false], ['deck', true], ['perched', false], ['perched', true]] as const)
  test(`discover ${mode} ${dark ? 'dark' : 'light'}`, async ({ open, shot }) => {
    const page = await open({ as: 'sam', path: '/discover', mode, dark });
    await page.getByRole('link', { name: /Makers and menders/ }).waitFor();
    // Noor and Lena are followed by people Sam follows; people Sam already follows are not suggested.
    await page.getByRole('button', { name: 'Follow Lena Fischer' }).waitFor();
    check((await page.getByRole('button', { name: /^Follow(ing)? Mara/ }).count()) === 0, 'already followed people are left out');
    await shot(page, `discover-${mode}-${dark ? 'dark' : 'light'}`);
    await page.getByRole('button', { name: 'Follow Lena Fischer' }).scrollIntoViewIfNeeded();
    await shot(page, `discover-${mode}-${dark ? 'dark' : 'light'}-people`);
  });

test('discover follow and undo', async ({ open, a }) => {
  const page = await open({ as: 'sam', path: '/discover' });
  await page.getByRole('button', { name: 'Follow Lena Fischer' }).tap();
  await page.getByRole('button', { name: 'Following Lena Fischer' }).waitFor();
  await until(() => contacts(a).includes(pk('lena')), 'follow is published');
  check(contacts(a).length === 7, 'nobody else was dropped');
  await page.getByRole('button', { name: 'Following Lena Fischer' }).tap();
  await until(() => contacts(a).length === 6, 'unfollow is published');
});

test('discover pack follow all', async ({ open, shot, a }) => {
  const page = await open({ as: 'sam', path: '/discover' });
  await page.getByRole('link', { name: /Makers and menders/ }).tap();
  await page.getByRole('heading', { name: 'Makers and menders' }).waitFor();
  for (let i = 0; i < 4; i++) await page.screenshot({ path: `screenshots/motion/pack-open-${i}.png` });
  await page.waitForTimeout(1400);
  await shot(page, 'pack-deck');
  const all = page.locator('section').getByRole('button', { name: 'Follow 1 more' });
  await all.tap();
  for (let i = 0; i < 4; i++) await page.screenshot({ path: `screenshots/motion/pack-follow-${i}.png` });
  await until(() => contacts(a).includes(pk('noor')), 'the new person is followed');
  check(contacts(a).length === 7, 'the others stay');
  await page.locator('section').getByRole('button', { name: 'Following', exact: true }).first().waitFor();
  await shot(page, 'pack-followed');
  await page.getByRole('button', { name: 'Undo' }).tap();
  await until(() => contacts(a).length === 6, 'undo is published');
});

test('discover search people topics and notes', async ({ open, shot, a }) => {
  const page = await open({ as: 'sam', path: '/discover' });
  await field(page).fill('pencils');
  await page.getByText('Lena Fischer').waitFor();
  await until(() => a.requests.some((f) => f.some((x) => x.search === 'pencils')), 'the search relay is asked');
  await field(page).fill('mug');
  await page.getByText(/draw the same mug/).waitFor();
  await page.getByRole('link', { name: /mug/ }).first().waitFor();
  await shot(page, 'search-mug');
  await field(page).fill('zzzz qqq xxxx vvvv');
  await page.getByText('No people or topics match. Try a shorter word.').waitFor();
  await page.getByRole('button', { name: 'Clear' }).tap();
  await page.getByRole('heading', { name: 'Topics' }).waitFor();
});

test('discover search survives without search relays', async ({ open, a, b, shot }) => {
  const page = await open({ as: 'sam' });
  await page.waitForTimeout(1500);
  await a.stop();
  await b.stop();
  await page.getByRole('button', { name: 'Discover' }).or(page.getByRole('tab', { name: 'Discover' })).first().tap();
  await field(page).fill('mara');
  await page.getByRole('button', { name: 'Following Mara Lindqvist' }).waitFor();
  await page.getByText(/only what is already on this device/).waitFor({ timeout: 20000 });
  await shot(page, 'search-offline');
});

test('discover pasted ids and addresses', async ({ open, world, shot, a }) => {
  const page = await open({ as: 'sam', path: '/search' });
  await field(page).fill(`nostr:${npubEncode(pk('pim'))}`);
  // Under the name: the description, until the address has been confirmed.
  await page.getByRole('link', { name: /^Pim de Wit (Ferry|.+@)/ }).last().waitFor();
  await field(page).fill(`https://njump.me/${noteEncode(world.notes['bees']!.id)}`);
  await page.getByText(/Forty thousand of them/).waitFor();
  await shot(page, 'search-pasted');
  await page.route('https://hives.example/**', (r: any) => r.fulfill({ json: { names: { noor: pk('noor') } }, headers: { 'access-control-allow-origin': '*' } }));
  await field(page).fill('noor@hives.example');
  await page.getByRole('link', { name: 'Noor Haddad noor@hives.example' }).last().waitFor();
  await shot(page, 'search-address');
  // A key pasted into the wrong place goes nowhere.
  const asked = a.requests.length;
  await field(page).fill(nsecEncode(PEOPLE.sam.sk));
  await page.getByText('That is an account key').waitFor();
  await page.waitForTimeout(600);
  const sent = a.requests.slice(asked).flat();
  check(!JSON.stringify(a.requests).includes('nsec1'), 'the key was not sent');
  // Words typed before may still be on their way out, but nothing else.
  check(sent.every((x) => !x.search || x.search === 'noor'), `only earlier words were asked: ${sent.map((x) => x.search).join()}`);
  await field(page).fill('nobody@hives.example');
  await page.getByText('Nobody is listed at nobody@hives.example.').waitFor();
});

test('discover topic', async ({ open, shot, a }) => {
  // A wall of topics is not worth reading.
  a.add(finalizeEvent({ kind: 1, created_at: Math.floor(Date.now() / 1000), content: 'win big', tags: ['bread', ...'abcdefghij'].map((t) => ['t', t]) }, PEOPLE.pim.sk));
  const page = await open({ as: 'sam', path: '/t/bread' });
  await page.getByText(/plan an entire trip around/).waitFor();
  check((await page.getByText('win big').count()) === 0, 'spam is left out');
  await shot(page, 'topic-deck');
  await page.getByRole('button', { name: 'Write' }).tap();
  check(/#bread/.test(await page.getByRole('textbox').last().inputValue()), 'the topic is in the new note');
  const empty = await open({ as: 'sam', path: '/t/nothinghere', mode: 'perched' });
  await empty.getByText('Quiet in here').waitFor();
  await shot(empty, 'topic-empty');
});

test('discover search that finds nothing says so', async ({ open, shot }) => {
  const page = await open({ as: 'sam', path: '/search?q=zzqq' });
  await page.getByText('No people or topics match. Try a shorter word.').waitFor();
  await shot(page, 'search-nothing');
  await page.getByRole('link', { name: 'Open #zzqq' }).click();
  await page.locator('section[aria-label="Topic"]').getByText('Quiet in here').waitFor();
});
