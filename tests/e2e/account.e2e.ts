import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { npubEncode, nsecEncode } from 'nostr-tools/nip19';
import { PEOPLE } from '../mock-relay/seed.ts';
import { MockSigner } from '../mock-relay/signer.ts';
import { BASE, check, SHOTS, test, touch, until } from './harness.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
const PIC = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900"><rect width="600" height="900" fill="#e4572e"/><circle cx="300" cy="380" r="190" fill="#ffd98a"/><circle cx="230" cy="350" r="26"/><circle cx="370" cy="350" r="26"/><path d="M210 440q90 90 180 0" stroke="#000" stroke-width="18" fill="none"/></svg>',
);
const settle = (page: any) => page.waitForTimeout(700);
const heading = (page: any, name: string | RegExp) => page.getByRole('heading', { name });
const choose = async (page: any, click: () => Promise<unknown>, files: any) => {
  const [c] = await Promise.all([page.waitForEvent('filechooser'), click()]);
  await c.setFiles(files);
};
const own = { signer: createHash('sha256').update('sample signer').digest() };

test('account: start, follow a pack, name and photo', async ({ open, shot, a }) => {
  const page = await open();
  await settle(page);
  await shot(page, 'account-welcome');
  await page.getByRole('button', { name: 'Start' }).tap();
  await heading(page, 'Who do you want to hear from?').waitFor();
  await page.getByText('Makers and menders').waitFor();
  // The avatars are still tumbling in.
  mkdirSync(`${SHOTS}/motion`, { recursive: true });
  for (let i = 0; i < 6; i++) {
    await page.screenshot({ path: `${SHOTS}/motion/packs-${i}.png` });
  }
  await settle(page);
  await shot(page, 'account-packs');
  await page.getByRole('button', { name: 'Follow all in Makers and menders' }).tap();
  for (let i = 0; i < 6; i++) await page.screenshot({ path: `${SHOTS}/motion/follow-${i}.png` });
  await page.getByText('You follow 5 people').waitFor();
  await settle(page);
  await shot(page, 'account-packs-followed');
  // Changing one's mind twice, faster than anything can be signed.
  const pack = page.getByRole('button', { name: 'Follow all in Early risers' });
  await pack.tap();
  await pack.tap();
  await page.getByRole('button', { name: 'Continue' }).tap();
  await heading(page, 'What should people call you?').waitFor();
  await settle(page);
  await page.getByLabel('Name', { exact: true }).fill('Robin');
  await choose(page, () => page.getByRole('button', { name: 'Add a photo' }).tap(), { name: 'me.svg', mimeType: 'image/svg+xml', buffer: PIC });
  await page.getByRole('button', { name: 'Change photo' }).waitFor();
  await until(() => a.files.size === 1, 'photo uploaded');
  await settle(page);
  await shot(page, 'account-name');
  await page.getByRole('button', { name: 'Done' }).tap();
  await until(() => a.received.some((e) => e.kind === 0), 'profile published');
  const profile = JSON.parse(a.received.find((e) => e.kind === 0)!.content);
  check(profile.name === 'Robin' && profile.picture.startsWith('http://localhost'), 'name and picture');
  const file = [...a.files.values()][0]!;
  check(file.type === 'image/jpeg' && file.body.length < 200_000, `small jpeg (${file.type}, ${file.body.length})`);
  await until(async () => (await page.locator('section[aria-label]').count()) === 0, 'back at the feed');
  await page.getByRole('button', { name: 'You', exact: true }).tap();
  await heading(page, 'Robin').waitFor();
  await page.getByText('Back up your account').waitFor();
  await settle(page);
  await shot(page, 'account-you-new');
});

test('account: skipping everything still leads to the feed', async ({ open }) => {
  const page = await open();
  await page.getByRole('button', { name: 'Start' }).click();
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await heading(page, 'What should people call you?').waitFor();
  await page.waitForTimeout(500);
  await page.locator('section[aria-label="Your name"]').getByRole('button', { name: 'Skip for now' }).click();
  await until(async () => (await page.locator('section[aria-label]').count()) === 0, 'at the feed');
});

test('account: backup, sign out, come back with the file', async ({ open, shot }) => {
  const page = await open();
  // The share sheet cannot be driven, so save like a browser without one.
  await page.evaluate(() => Object.defineProperty(navigator, 'canShare', { value: undefined }));
  await page.getByRole('button', { name: 'Start' }).click();
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await page.waitForTimeout(500);
  await page.getByLabel('Name', { exact: true }).fill('Robin');
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'You', exact: true }).click();
  await page.getByRole('link', { name: /Settings/ }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await heading(page, 'You have no backup').waitFor();
  await settle(page);
  await shot(page, 'account-signout-unsafe');
  // A tap is not enough.
  await page.getByRole('button', { name: 'Hold to sign out' }).tap();
  await page.waitForTimeout(300);
  check(await heading(page, 'You have no backup').isVisible(), 'still here after a tap');
  await page.getByRole('button', { name: 'Back up first' }).click();
  await page.getByRole('button', { name: /An encrypted file/ }).waitFor();
  await settle(page);
  await shot(page, 'account-backup-ways');
  await page.getByRole('button', { name: /An encrypted file/ }).click();
  await page.getByLabel('Choose a password').waitFor();
  await page.waitForTimeout(500);
  await page.getByLabel('Choose a password').fill('short');
  await page.getByRole('button', { name: 'Make backup' }).click();
  await page.getByText('Use at least 10 characters').waitFor();
  await shot(page, 'account-backup-error');
  await page.getByRole('button', { name: 'Suggest a phrase' }).click();
  const phrase = await page.getByLabel('Choose a password').inputValue();
  check(/^([a-z]+ ){5}and [a-z]+ [a-z]+$/.test(phrase) && (await page.getByText(phrase, { exact: true }).isVisible()), `a phrase, shown in full (${phrase})`);
  await settle(page);
  await shot(page, 'account-backup-phrase');
  await page.getByRole('button', { name: 'Make backup' }).click();
  await page.getByText('Your backup is ready').waitFor({ timeout: 30000 });
  check(await page.getByRole('button', { name: 'It is stored safely' }).isDisabled(), 'cannot claim it before saving');
  await settle(page);
  await shot(page, 'account-backup-ready');
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save the file' }).click()]);
  const file = await d.path();
  check(d.suggestedFilename() === 'yeti-backup-robin.txt', d.suggestedFilename());
  const text = readFileSync(file, 'utf8');
  check(text.includes('ncryptsec1') && !text.includes(phrase), 'encrypted text, no password');
  await page.getByRole('button', { name: 'It is stored safely' }).click();
  await heading(page, 'You are backed up').waitFor();
  await settle(page);
  await shot(page, 'account-backup-done');
  await page.getByRole('button', { name: 'Done' }).click();
  await until(async () => (await page.getByLabel('Choose a password').count()) + (await heading(page, 'You are backed up').count()) === 0, 'back in settings');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await heading(page, 'Sign out?').waitFor();
  await settle(page);
  await shot(page, 'account-signout');
  await page.locator('section[aria-label="Sign out"]').getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('button', { name: 'Start' }).waitFor();
  const left = await page.evaluate(async () => {
    const db: IDBDatabase = await new Promise((r) => Object.assign(indexedDB.open('yeti-keys'), { onsuccess: (e: any) => r(e.target.result) }));
    return new Promise((r) => (db.transaction('secrets').objectStore('secrets').count().onsuccess = (e: any) => r(e.target.result)));
  });
  check(left === 0, 'no key left on the device');

  await page.getByRole('link', { name: 'I already have an account' }).click();
  await settle(page);
  await shot(page, 'account-signin');
  await choose(page, () => page.getByRole('button', { name: /Open a backup file/ }).click(), file);
  await page.getByLabel('Password of the backup').fill('wrong password');
  await page.locator('form').getByRole('button', { name: 'Sign in' }).click();
  await page.getByText('That password does not open this backup').waitFor({ timeout: 30000 });
  await settle(page);
  await shot(page, 'account-signin-backup');
  await page.getByLabel('Password of the backup').fill(phrase);
  await page.locator('form').getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('button', { name: 'You', exact: true }).click({ timeout: 30000 });
  await heading(page, 'Robin').waitFor();
  check((await page.getByText('Back up your account').count()) === 0, 'counts as backed up');

  // The page that could be printed: its code is a link with the backup behind the #.
  const encrypted = /ncryptsec1\w+/.exec(text)![0];
  const other = await open({ path: `/sign-in#${encrypted}` });
  check((await other.getByLabel('Account key, backup or signer link').inputValue()) === encrypted, 'filled in');
  check(!(await other.evaluate(() => location.href + JSON.stringify(history.state))).includes('ncryptsec'), 'nothing stays in the address or the history');
  await settle(other);
  await shot(other, 'account-signin-paper');
  // As someone may remember it.
  await other.getByLabel('Password of the backup').fill(`${phrase[0]!.toUpperCase()}${phrase.slice(1)}.`);
  await other.locator('form').getByRole('button', { name: 'Sign in' }).click();
  await other.getByRole('button', { name: 'You', exact: true }).click({ timeout: 30000 });
  await heading(other, 'Robin').waitFor();
});

test('account: 24 words on paper bring the same account back', async ({ open, shot }) => {
  const page = await open({ as: 'sam', path: '/you/backup' });
  await page.getByRole('button', { name: /24 words on paper/ }).tap();
  await settle(page);
  await shot(page, 'account-words-before');
  const hold = await page.getByRole('button', { name: 'Hold to show the words' }).boundingBox();
  const t = await touch(page);
  // The chest follows the button: up while it is held, and back when it is let go.
  const chest = () => page.locator('[data-pose="chest"] canvas').evaluate((c: HTMLCanvasElement) => c.toDataURL().length + c.toDataURL().slice(-400));
  await until(async () => (await page.locator('[data-pose="chest"] canvas[data-on="chest"]').count()) === 1, 'he is there');
  await page.waitForTimeout(300);
  const buried = await chest();
  await t.down(hold.x + 60, hold.y + 20);
  await page.waitForTimeout(600);
  check((await chest()) !== buried, 'the chest comes up');
  await t.up();
  await until(async () => (await chest()) === buried, 'and sinks back');
  check((await page.locator('ol li').count()) === 0, 'nothing is shown');
  await t.down(hold.x + 60, hold.y + 20);
  await page.locator('ol li').first().waitFor();
  await t.up();
  const words: string[] = await page.locator('ol li').allInnerTexts();
  check(words.length === 24 && words.every((w) => /^[a-z]{3,8}$/.test(w)), `24 words (${words.length})`);
  await settle(page);
  await shot(page, 'account-words');
  // Copying takes a decision of its own: a tap does not unlock it.
  await page.evaluate(() => {
    navigator.clipboard.writeText = async (t: string) => void ((window as any).copied = t);
  });
  const lock = page.getByRole('button', { name: 'Hold to unlock copying' });
  await lock.scrollIntoViewIfNeeded();
  await lock.tap();
  await page.waitForTimeout(300);
  check((await page.getByRole('button', { name: 'Copy the words' }).count()) === 0, 'still locked after a tap');
  const at = await lock.boundingBox();
  await t.down(at.x + 60, at.y + 20);
  await page.getByRole('button', { name: 'Copy the words' }).waitFor();
  await t.up();
  await page.waitForTimeout(300);
  check((await page.evaluate(() => (window as any).copied)) === undefined, 'letting go does not copy');
  await page.getByRole('button', { name: 'Copy the words' }).tap();
  await page.getByText('Words copied').waitFor();
  check((await page.evaluate(() => (window as any).copied)) === words.join(' '), 'all of them, in order');
  await page.getByRole('button', { name: 'Copy the words' }).scrollIntoViewIfNeeded();
  await shot(page, 'account-words-copy');
  await page.getByRole('button', { name: 'I wrote them down' }).tap();
  for (let i = 0; i < 3; i++) {
    await page.getByText(`${i + 1} of 3`).waitFor();
    const at = Number(/word (\d+)/.exec(await page.getByRole('heading', { name: /Which is word/ }).innerText())![1]);
    if (!i) {
      const other = (await page.locator('[class*="option"] button').allInnerTexts()).find((w: string) => w !== words[at - 1]);
      await page.getByRole('button', { name: other, exact: true }).tap();
      await page.getByText('That is another word').waitFor();
      await settle(page);
      await shot(page, 'account-words-check');
    }
    await page.getByRole('button', { name: words[at - 1], exact: true }).tap();
  }
  await heading(page, 'You are backed up').waitFor();
  await page.locator('[data-pose="bury"] canvas[data-on="bury"]').waitFor();

  for (const mode of ['deck', 'perched'] as const) {
    const back = await open({ path: '/sign-in', mode, dark: mode === 'perched' });
    await back.getByRole('link', { name: /Type your 24 words/ }).tap();
    const field = back.getByLabel('The words from your paper, in order');
    await field.fill(`${words.slice(0, 23).join(' ')} ${words[23]!.slice(0, 3)}`);
    await settle(back);
    await shot(back, `account-words-typing-${mode}`);
    await back.locator('section[aria-label="Your words"] form').getByRole('button', { name: 'Sign in' }).tap();
    await back.getByRole('alert').filter({ hasText: /Word 24|There should be 24|belong together/ }).waitFor();
    await field.fill(words.map((w, i) => `${i + 1}. ${w[0]!.toUpperCase()}${w.slice(1)}`).join('\n'));
    await back.locator('section[aria-label="Your words"] form').getByRole('button', { name: 'Sign in' }).tap();
    await back.locator('canvas[data-on="treasure"]').waitFor();
    await back.getByRole('button', { name: 'You', exact: true }).click({ timeout: 15000 });
    await heading(back, 'Sam Rivera').waitFor();
  }

  // Nobody knows either of the accounts these could be. Pasted in the first field, they end up in the right place.
  const other = await open({ path: '/sign-in' });
  await other.getByLabel('Account key, backup or signer link').fill('what bleak badge arrange retreat wolf trade produce cricket blur garlic valid proud rude strong choose busy staff weather area salt hollow arm fade');
  await other.locator('form').getByRole('button', { name: 'Sign in' }).tap();
  await other.locator('section[aria-label="Your words"] form').getByRole('button', { name: 'Sign in' }).tap();
  await other.getByRole('button', { name: /If the words are from another app/ }).waitFor();
  await settle(other);
  await shot(other, 'account-words-which');
  await other.getByRole('button', { name: /If the words are from another app/ }).tap();
  await other.getByRole('button', { name: 'You', exact: true }).waitFor({ timeout: 15000 });
  check((await other.evaluate(() => JSON.stringify(localStorage))).includes('d41b22899549e1f3d335a31002cfd382174006e166d3e658e3a5eecdb6463573'), 'the account other apps make of them');
});

test('account: the private key can be copied and taken away', async ({ open, shot }) => {
  const page = await open({ as: 'sam', path: '/you/backup' });
  await page.evaluate(() => {
    navigator.clipboard.writeText = async (t: string) => void ((window as any).copied = t);
  });
  await page.getByRole('button', { name: /Copy the private key/ }).tap();
  await settle(page);
  const hold = await page.getByRole('button', { name: 'Hold to show the key' }).boundingBox();
  const t = await touch(page);
  await t.down(hold.x + 60, hold.y + 20);
  await page.getByRole('button', { name: 'Copy the key' }).waitFor();
  await t.up();
  await page.waitForTimeout(300);
  check(await page.getByRole('button', { name: 'It is stored safely' }).isDisabled(), 'cannot claim it before copying');
  await page.getByRole('button', { name: 'Copy the key' }).tap();
  await page.getByText('Private key copied').waitFor();
  check((await page.evaluate(() => (window as any).copied)) === nsecEncode(PEOPLE.sam.sk), 'the key itself');
  await page.waitForTimeout(4500);
  await shot(page, 'account-key-copy');
  await page.getByRole('button', { name: 'It is stored safely' }).tap();
  await heading(page, 'You are backed up').waitFor();
});

test('account: sign in with a key, and the wrong things', async ({ open }) => {
  const page = await open({ path: '/sign-in' });
  const field = page.getByLabel('Account key, backup or signer link');
  await field.fill('npub1' + 'q'.repeat(58));
  await page.locator('form').getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('alert').waitFor();
  await field.fill(nsecEncode(PEOPLE.sam.sk));
  check((await field.getAttribute('type')) === 'password', 'key is hidden');
  await page.locator('form').getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('button', { name: 'You', exact: true }).click();
  await heading(page, 'Sam Rivera').waitFor();
});

test('account: signer link and signer app', async ({ open, shot, a }) => {
  const signer = new MockSigner(a, PEOPLE.mara.sk, own.signer);
  try {
    const page = await open({ path: '/sign-in' });
    await page.getByLabel('Account key, backup or signer link').fill(signer.link);
    await page.locator('form').getByRole('button', { name: 'Sign in' }).click();
    await page.getByRole('button', { name: 'You', exact: true }).click();
    await heading(page, 'Mara Lindqvist').waitFor();
    // Follows someone through the signer, also after a restart.
    await page.reload();
    await heading(page, 'Mara Lindqvist').waitFor();
    await page.goto(`${BASE}/p/${PEOPLE.rafa.pubkey}`);
    await page.getByRole('button', { name: 'Follow Rafael Costa' }).click();
    await until(() => a.received.some((e) => e.kind === 3 && e.pubkey === PEOPLE.mara.pubkey && e.tags.some((t) => t[1] === PEOPLE.rafa.pubkey) && e.tags.length === 5), 'signed remotely, earlier follows kept');

    const other = await open({ path: '/sign-in' });
    await other.getByRole('link', { name: /Use a signer app/ }).click();
    const link = other.locator('a[href^="nostrconnect:"]').first();
    await link.waitFor();
    await settle(other);
    await shot(other, 'account-signer-app');
    await other.waitForTimeout(500);
    signer.scan(await link.getAttribute('href'));
    await other.getByRole('button', { name: 'You', exact: true }).click();
    await heading(other, 'Mara Lindqvist').waitFor();
  } finally {
    signer.stop();
  }
});

test('account: profile, follow, mute', async ({ open, shot, a }) => {
  const page = await open({ as: 'sam', path: `/p/${PEOPLE.noor.pubkey}` });
  await heading(page, 'Noor Haddad').waitFor();
  await page.locator('section article').first().waitFor();
  await settle(page);
  await shot(page, 'account-profile');
  await page.getByRole('button', { name: 'Follow Noor Haddad' }).tap();
  for (let i = 0; i < 5; i++) await page.screenshot({ path: `${SHOTS}/motion/profile-follow-${i}.png` });
  await page.getByRole('button', { name: 'Following Noor Haddad' }).waitFor();
  await until(() => a.received.some((e) => e.kind === 3 && e.tags.length === 7), 'follow published, others kept');
  await page.getByRole('button', { name: 'More' }).first().click();
  await settle(page);
  await shot(page, 'account-profile-options');
  await page.getByRole('button', { name: /Mute/ }).click();
  await heading(page, 'You muted this person').waitFor();
  await until(() => a.received.some((e) => e.kind === 10000 && e.tags.some((t) => t[1] === PEOPLE.noor.pubkey)), 'mute published');
  await settle(page);
  await shot(page, 'account-profile-muted');
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.locator('section article').first().waitFor();
  check((await page.locator('main article').getByText('nothing').count()) === 0, 'feed is there');
});

test('account: the button on a profile copies its link', async ({ open, shot }) => {
  for (const mode of ['deck', 'perched'] as const)
    for (const [path, who] of [[`/p/${PEOPLE.noor.pubkey}`, 'noor'], ['/you', 'sam']] as const) {
      const page = await open({ as: 'sam', path, mode, dark: who === 'sam' });
      await page.evaluate(() => {
        navigator.clipboard.writeText = async (t: string) => void ((window as unknown as { copied: string }).copied = t);
      });
      await page.getByRole('button', { name: 'Copy profile link' }).tap();
      await page.getByText('Link copied').waitFor();
      const copied = await page.evaluate(() => (window as unknown as { copied: string }).copied);
      check(copied === `${BASE}/p/${npubEncode(PEOPLE[who].pubkey)}`, `${who}: ${copied}`);
      await shot(page, `account-share-${who}-${mode}`);
    }
});

test('account: edit profile', async ({ open, shot, a }) => {
  const page = await open({ as: 'sam', path: '/you' });
  await heading(page, 'Sam Rivera').waitFor();
  await page.getByRole('link', { name: 'Edit profile' }).click();
  await settle(page);
  await shot(page, 'account-edit');
  const save = page.getByRole('button', { name: 'Save' });
  check(await save.isDisabled(), 'nothing to save yet');
  await page.getByLabel('Name', { exact: true }).fill('Sam R');
  await page.getByLabel('Website').fill('not a site');
  await save.click();
  await page.getByText('That is not a web address').waitFor();
  await page.getByLabel('Website').fill('sam.example');
  await save.click();
  await heading(page, 'Sam R').waitFor();
  await until(() => a.received.some((e) => e.kind === 0), 'published');
  const p = JSON.parse(a.received.find((e) => e.kind === 0)!.content);
  check(p.display_name === 'Sam R' && p.name === 'sam' && p.website === 'https://sam.example/' && p.nip05 === 'sam@home.example', JSON.stringify(p));
});

test('account: connections', async ({ open, shot, a, b }) => {
  const page = await open({ as: 'sam', path: '/settings/connections' });
  await page.getByText('Working, fast.').first().waitFor();
  await settle(page);
  await shot(page, 'account-connections');
  const relayB = b.url.replace('ws://', '');
  await page.getByRole('button', { name: `Add ${relayB}` }).click();
  await until(() => a.received.some((e) => e.kind === 10002 && e.tags.length === 2), 'added');
  const field = page.getByLabel('Server address');
  await field.fill('nonsense');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByText('That is not a server address').waitFor();
  await field.fill('ws://localhost:59999');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByText('No answer from there').waitFor({ timeout: 12000 });
  await settle(page);
  await shot(page, 'account-connections-add');
  await field.fill('');
  await page.getByRole('button', { name: new RegExp(`^${relayB}`) }).click();
  await settle(page);
  await shot(page, 'account-connection');
  await page.getByRole('switch', { name: 'Read here' }).click();
  await until(() => a.received.some((e) => e.kind === 10002 && e.tags.some((t) => t[2] === 'write')), 'only posting');
  await page.locator('section[aria-label="Connection"]').last().getByRole('button', { name: 'Remove' }).click();
  await page.getByText(`Removed ${relayB}`).waitFor();
  await page.getByRole('button', { name: 'Undo' }).click();
  await until(() => a.received.filter((e) => e.kind === 10002).at(-1)!.tags.length === 2, 'undone');
  // The last one for posting cannot go.
  await page.getByRole('button', { name: new RegExp(`^${relayB}`) }).click();
  await page.locator('section[aria-label="Connection"]').last().getByRole('button', { name: 'Remove' }).click();
  await until(() => a.received.filter((e) => e.kind === 10002).at(-1)!.tags.length === 1, 'removed');
  await settle(page);
  await page.getByRole('button', { name: new RegExp(`^${a.url.replace('ws://', '')}`) }).click();
  await settle(page);
  await page.getByRole('switch', { name: 'Post here' }).click();
  await page.getByText('Keep at least one connection for posting').waitFor();
  check((await page.getByRole('switch', { name: 'Post here' }).getAttribute('aria-checked')) === 'true', 'switch went back');
});

test('account: settings, advanced, accounts', async ({ open, shot }) => {
  const page = await open({ as: 'sam', path: '/settings' });
  await settle(page);
  await shot(page, 'account-settings');
  await page.getByRole('radio', { name: 'Dark' }).click();
  await page.waitForTimeout(60);
  await page.getByRole('radio', { name: 'Light' }).click();
  await settle(page);
  check((await page.evaluate(() => document.documentElement.dataset['theme'])) === 'light', 'theme follows the last tap');
  const [knob, light] = await page.evaluate(() => {
    const l = document.querySelector('[role=radio][aria-checked=true][tabindex="0"]')!;
    return [l.parentElement!.firstElementChild!.getBoundingClientRect().left, l.getBoundingClientRect().left];
  });
  check(Math.abs(knob - light) < 2, `knob sits under the choice (${knob}, ${light})`);
  await page.getByRole('radio', { name: 'Perched' }).click();
  await page.getByRole('switch', { name: 'Calm motion' }).click();
  check(await page.evaluate(() => 'calm' in document.documentElement.dataset), 'calm');
  await settle(page);
  await shot(page, 'account-settings-perched');
  await page.getByRole('button', { name: 'Add another account' }).click();
  await settle(page);
  await page.getByRole('button', { name: /With an account key/ }).click();
  await page.getByLabel('Account key, backup or signer link').fill(nsecEncode(PEOPLE.june.sk));
  await page.locator('form').getByRole('button', { name: 'Sign in' }).click();
  await until(async () => (await page.locator('section[aria-label]').count()) === 0, 'signed in as June');
  await page.goto(`${BASE}/settings`);
  await page.getByRole('button', { name: /Sam Rivera/ }).click();
  await page.goto(`${BASE}/settings/advanced`);
  await settle(page);
  await shot(page, 'account-advanced');
  await page.getByRole('button', { name: /Private key/ }).click();
  await settle(page);
  const t = await touch(page);
  const box = await page.getByRole('button', { name: 'Hold to show the key' }).boundingBox();
  await t.down(box.x + 100, box.y + 20);
  await page.waitForTimeout(600);
  await shot(page, 'account-hold');
  await page.waitForTimeout(900);
  await t.up();
  await page.getByText(nsecEncode(PEOPLE.sam.sk)).waitFor();
  await shot(page, 'account-secret');
});

test('account: the backup reminder comes up by itself, once', async ({ open, shot }) => {
  const page = await open();
  await page.getByRole('button', { name: 'Start' }).click();
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await page.waitForTimeout(500);
  // Two days later.
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('yeti:session')!);
    s.accounts[0].createdAt -= 2 * 86400_000;
    localStorage.setItem('yeti:session', JSON.stringify(s));
  });
  await page.goto(`${BASE}/`);
  await heading(page, 'Do not lose your account').waitFor({ timeout: 12000 });
  await settle(page);
  await shot(page, 'account-reminder');
  await page.getByRole('button', { name: 'Remind me later' }).click();
  await page.waitForTimeout(5500);
  check((await heading(page, 'Do not lose your account').count()) === 0, 'does not nag');
});

test('account: iPhone in the browser is told about the Home Screen', async ({ browser, shot }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
  try {
    const page = await context.newPage();
    await page.goto(`${BASE}/`);
    await page.getByRole('link', { name: 'Put it on your Home Screen first' }).click();
    await page.getByText('Add to Home Screen').waitFor();
    await settle(page);
    await shot(page, 'account-install');
  } finally {
    await context.close();
  }
});

test('account: dark and perched', async ({ open, shot }) => {
  for (const [mode, dark] of [['deck', true], ['perched', false], ['perched', true]] as const) {
    const tag = `${mode}-${dark ? 'dark' : 'light'}`;
    const w = await open({ mode, dark });
    await settle(w);
    await shot(w, `account-welcome-${tag}`);
    await w.getByRole('button', { name: 'Start' }).click();
    await w.getByText('Makers and menders').waitFor();
    await settle(w);
    await shot(w, `account-packs-${tag}`);
    const page = await open({ as: 'sam', mode, dark, path: `/p/${PEOPLE.mara.pubkey}` });
    await page.locator('section article').first().waitFor();
    for (const [path, name] of [[null, 'profile'], ['/you', 'you'], ['/settings', 'settings'], ['/settings/connections', 'connections'], ['/you/edit', 'edit'], ['/you/backup', 'backup']] as const) {
      if (path) await page.goto(`${BASE}${path}`);
      await settle(page);
      await page.waitForTimeout(300);
      await shot(page, `account-${name}-${tag}`);
    }
  }
});
