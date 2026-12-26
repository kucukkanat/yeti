import { encrypt, getConversationKey } from 'nostr-tools/nip44';
import { noteEncode, npubEncode } from 'nostr-tools/nip19';
import { finalizeEvent } from 'nostr-tools/pure';
import { PEOPLE, type PersonId } from '../mock-relay/seed.ts';
import { BASE, check, test, until } from './harness.ts';

const now = () => Math.floor(Date.now() / 1000);
const by = (id: PersonId, kind: number, content: string, tags: string[][] = [], ago = 0) => finalizeEvent({ kind, content, tags, created_at: now() - ago }, PEOPLE[id].sk);

test('hidden: people, words and topics muted in another app', async ({ open, shot, a, world }) => {
  const { sam } = PEOPLE;
  const secret = encrypt(JSON.stringify([['p', PEOPLE.otto.pubkey], ['word', 'bucket']]), getConversationKey(sam.sk, sam.pubkey));
  a.add(by('sam', 10000, secret, [['p', PEOPLE.june.pubkey], ['t', 'film']], 100));
  const page = await open({ as: 'sam', mode: 'perched' });
  await page.getByText('leeks').first().waitFor();
  const words = () => page.evaluate(() => document.body.innerText);
  await until(async () => !/1958 receiver|same mug every day|#film/.test(await words()), 'gone from the feed');
  // June wrote the first note, Tobi said "bucket" below it, Mara is fine.
  await page.goto(`${BASE}/n/${noteEncode(world.notes['r7']!.id)}`);
  await page.getByText('A note from someone you muted').waitFor();
  await page.getByText('Trying this with a leek').waitFor();
  await shot(page, 'hidden-above');
  await page.goto(`${BASE}/n/${noteEncode(world.notes['mug']!.id)}`);
  await page.getByText('Trying this with a leek').waitFor();
  check(!(await words()).includes('bucket'), 'the word is gone from the replies');
  await page.goto(`${BASE}/search?q=radio`);
  await page.waitForTimeout(1500);
  check(!(await words()).includes('bakelite'), 'and from search');
});

test('hidden: an address shows only when its website confirms it', async ({ open, a }) => {
  a.add(by('lena', 0, JSON.stringify({ name: 'mara', display_name: 'Mara Lindqvist', nip05: 'mara@fjordmail.example' })));
  const page = await open({ as: 'sam', path: `/p/${npubEncode(PEOPLE.mara.pubkey)}` });
  await page.getByText('mara@fjordmail.example').waitFor();
  await page.goto(`${BASE}/p/${npubEncode(PEOPLE.lena.pubkey)}`);
  await page.getByRole('heading', { name: 'Mara Lindqvist' }).waitFor();
  await page.waitForTimeout(800);
  check((await page.getByText('mara@fjordmail.example').count()) === 0, 'a copy does not get the address');
});

test('hidden: a topic opens on its newest notes', async ({ open, a }) => {
  const page = await open({ as: 'sam', mode: 'perched' });
  await page.getByText('leeks').first().waitFor();
  await page.waitForTimeout(1500);
  for (let i = 0; i < 5; i++) a.add(by('pim', 1, `Fresh loaf ${i}`, [['t', 'bread']], 60 + i));
  await page.goto(`${BASE}/t/bread`);
  await page.getByText('Fresh loaf 0').waitFor();
  check((await page.getByText(/Show \d+ new/).count()) === 0, 'nothing is held back');
});
