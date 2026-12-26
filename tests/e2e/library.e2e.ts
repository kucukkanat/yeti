/* eslint-disable @typescript-eslint/no-explicit-any -- Playwright is installed globally, without types. */
import { naddrEncode, neventEncode, npubEncode } from 'nostr-tools/nip19';
import { finalizeEvent } from 'nostr-tools/pure';
import { PEOPLE, type PersonId } from '../mock-relay/seed.ts';
import { check, test, until, type Ctx } from './harness.ts';

const now = () => Math.floor(Date.now() / 1000);
const sign = (by: PersonId, kind: number, content: string, tags: string[][] = [], ago = 60) => finalizeEvent({ kind, content, tags, created_at: now() - ago }, PEOPLE[by].sk);
const top = (page: any) => page.locator('[data-layer]').last();
const button = (page: any, name: string | RegExp) => page.getByRole('button', { name, ...(typeof name === 'string' ? { exact: true } : {}) });
/** Opens the menu of the note on screen and picks something. */
async function menu(page: any, item: string | RegExp) {
  await page.locator('[data-layer] header').getByRole('button', { name: 'More', exact: true }).last().tap();
  await button(page, item).tap();
}
const sent = (relay: Ctx['a'], kind: number) => relay.received.filter((e) => e.kind === kind);
const noteAt = (world: Ctx['world'], key: string) => `/n/${neventEncode({ id: world.notes[key]!.id })}`;

test('library: react, save, see who reacted', async ({ open, shot, a, world }) => {
  const page = await open({ as: 'sam', path: noteAt(world, 'starter') });
  await page.getByText('Sourdough update').last().waitFor();
  await page.waitForTimeout(600);
  await menu(page, 'React with an emoji');
  await shot(page, 'library-react');
  await button(page, '🔥').tap();
  await until(() => sent(a, 7).some((e) => e.content === '🔥'), 'reaction sent');
  await page.getByRole('link', { name: /4 reactions/ }).tap();
  await until(async () => (await page.locator('[data-reaction]').count()) === 4, 'four people');
  await page.getByText('🔥').last().waitFor();
  await page.waitForTimeout(500);
  await shot(page, 'library-reactions');
  await page.goBack();
  await page.waitForTimeout(600);
  await menu(page, 'Save');
  await until(() => sent(a, 10003).length === 1, 'saved');
  const later = await open({ as: 'sam', path: '/saved', mode: 'perched' });
  await later.getByText('Sourdough update').waitFor();
  await shot(later, 'library-saved');
});

test('library: a poll is made and answered', async ({ open, shot, a }) => {
  const sam = await open({ as: 'sam', path: '/compose' });
  await sam.getByRole('textbox', { name: 'Note text' }).fill('Tea or coffee?');
  await button(sam, 'Add a poll').tap();
  check(await button(sam, 'Post').isDisabled(), 'needs choices');
  await sam.getByRole('textbox', { name: 'Choice 1' }).fill('Tea');
  await sam.getByRole('textbox', { name: 'Choice 2' }).fill('Coffee');
  await button(sam, 'Mark as sensitive').tap();
  await sam.getByRole('textbox', { name: /Covered until/ }).fill('Hot drinks');
  await shot(sam, 'library-poll-compose');
  await button(sam, 'Post').tap();
  await until(() => sent(a, 1068).length === 1, 'poll sent');
  const poll = sent(a, 1068)[0]!;
  check(poll.tags.some((t) => t[0] === 'content-warning' && t[1] === 'Hot drinks'), 'marked');

  for (const mode of ['deck', 'perched'] as const) {
    const mara = await open({ as: mode === 'deck' ? 'mara' : 'june', mode });
    await button(mara, 'Show it').first().tap();
    await mara.getByRole('radio', { name: 'Tea' }).tap();
    await shot(mara, `library-poll-${mode}`);
    await button(mara, 'Vote').tap();
    await mara.getByText(mode === 'deck' ? '1 vote' : '2 votes', { exact: true }).waitFor();
    await mara.getByText('100%').waitFor();
    await mara.waitForTimeout(500);
    await shot(mara, `library-poll-${mode}-voted`);
  }
});

test('library: muting words and conversations, and reporting', async ({ open, shot, a, b, world }) => {
  const page = await open({ as: 'sam', path: '/settings/muted' });
  await page.getByText('Nothing is muted').waitFor();
  await page.getByRole('textbox', { name: /to mute/ }).fill('Sourdough');
  await button(page, 'Mute').tap();
  await button(page, 'Unmute sourdough').waitFor();
  await page.getByRole('textbox', { name: /to mute/ }).fill('#Film');
  await button(page, 'Mute').tap();
  await button(page, 'Unmute #film').waitFor();
  await shot(page, 'library-muted');
  await button(page, 'Unmute #film').tap();
  await until(async () => (await button(page, 'Unmute #film').count()) === 0, 'back');

  const other = await open({ as: 'sam', path: noteAt(world, 'cat') });
  await other.getByText('The relay had 11 minutes').last().waitFor();
  await other.waitForTimeout(600);
  await menu(other, 'Report');
  await button(other, 'Spam').tap();
  await shot(other, 'library-report');
  await button(other, 'Send report').tap();
  await until(() => sent(a, 1984).length === 1, 'reported');
  check(sent(a, 1984)[0]!.tags[0]![2] === 'spam', 'with a reason');
  void b;
  await other.waitForTimeout(700);
  await menu(other, 'Mute this conversation');
  await until(() => sent(a, 10000).at(-1)?.tags.some((t) => t[0] === 'e' && t[1] === world.notes['cat']!.id), 'conversation muted');
  check(sent(a, 10000).at(-1)!.tags.some((t) => t[1] === 'sourdough'), 'the word is still there');
});

test('library: lists have a feed of their own', async ({ open, shot, a }) => {
  const page = await open({ as: 'sam', path: `/p/${npubEncode(PEOPLE.pim.pubkey)}` });
  await top(page).getByText('Pim de Wit').first().waitFor();
  await page.waitForTimeout(700);
  await menu(page, 'Add to a list');
  await page.getByRole('textbox', { name: 'Name of a new list' }).fill('Water');
  await button(page, 'Create').tap();
  await page.getByRole('switch', { name: 'Water' }).waitFor();
  check((await page.getByRole('switch', { name: 'Water' }).getAttribute('aria-checked')) === 'true', 'on it');
  await shot(page, 'library-add');
  const lists = await open({ as: 'sam', path: '/lists', mode: 'perched' });
  await lists.getByText('Water').tap();
  await lists.getByText('Fog so thick this morning').waitFor();
  await lists.waitForTimeout(500);
  await shot(lists, 'library-list');
  await menu(lists, 'Rename');
  await lists.getByRole('textbox', { name: 'Name', exact: true }).fill('Boats');
  await button(lists, 'Save').tap();
  await until(() => sent(a, 30000).at(-1)?.tags.some((t) => t[1] === 'Boats'), 'renamed');
  await lists.waitForTimeout(700);
  await menu(lists, /^Delete list/);
  await lists.getByText('No lists yet').waitFor();
});

test('library: articles, pins, followers', async ({ open, shot, a, world }) => {
  const mara = npubEncode(PEOPLE.mara.pubkey);
  const quoted = neventEncode({ id: world.notes['snow']!.id });
  const text = `Leeks *do not mind* the cold.\n\n## What you need\n\n1. A spade\n2. **Patience**\n   - and tea\n\n> Whatever you planted, the slugs planted it too.\n\n![Mug](${a.url.replace('ws', 'http')}/media/mug.svg)\n\nAsk nostr:${mara}, or read [the notes](https://hill.example/leeks). <script>alert(1)</script>\n\nnostr:${quoted}\n\n\`\`\`\nrow | leeks\n\`\`\``;
  a.add(sign('mara', 30023, text, [['d', 'leeks'], ['title', 'Leeks in the snow'], ['summary', 'Notes from a cold hill']]));
  a.add(sign('mara', 10001, '', [['e', world.notes['quote']!.id], ['e', world.notes['starter']!.id]]));
  const page = await open({ as: 'sam', path: '/articles' });
  await page.getByText('Leeks in the snow').tap();
  await page.getByRole('heading', { name: 'What you need' }).waitFor();
  await page.getByText('First proper snow on the allotment').waitFor();
  await page.waitForTimeout(500);
  await shot(page, 'library-article');
  check((await page.locator('article li').count()) === 3, 'lists');
  await button(page, 'Save').tap();
  await until(() => sent(a, 10003).at(-1)?.tags.some((t) => t[0] === 'a' && t[1] === `30023:${PEOPLE.mara.pubkey}:leeks`), 'saved by address');
  const dark = await open({ as: 'sam', path: `/a/${naddrEncode({ kind: 30023, pubkey: PEOPLE.mara.pubkey, identifier: 'leeks' })}`, mode: 'perched', dark: true });
  await dark.getByRole('heading', { name: 'What you need' }).waitFor();
  await shot(dark, 'library-article-dark');

  const profile = await open({ as: 'sam', path: `/p/${mara}` });
  // Only her own note counts as pinned.
  await profile.locator('[data-pinned]').waitFor();
  await profile.waitForTimeout(500);
  check((await profile.locator('[data-pinned]').count()) === 1, 'one pin');
  await shot(profile, 'library-profile');
  await profile.getByRole('link', { name: 'Followers' }).tap();
  // Sam, June and Otto follow Mara.
  await until(async () => (await top(profile).locator('[data-person]').count()) === 3, 'three followers');
  await profile.waitForTimeout(500);
  await shot(profile, 'library-followers');
  await profile.goBack();
  await profile.waitForTimeout(600);
  await profile.getByRole('link', { name: 'Following 4' }).tap();
  await until(async () => (await top(profile).locator('[data-person]').count()) === 4, 'follows four');
});

test('library: files in messages', async ({ open, shot, a }) => {
  const sam = await open({ as: 'sam', path: `/messages/${npubEncode(PEOPLE.mara.pubkey)}` });
  await top(sam).getByText('Bring gloves').waitFor();
  const attach = async (f: { name: string; mimeType: string; buffer: Buffer }) => {
    const [chooser] = await Promise.all([sam.waitForEvent('filechooser'), button(sam, 'Attach a file').tap()]);
    await chooser.setFiles(f);
    await button(sam, 'Remove file').waitFor();
  };
  const png = Buffer.from(await sam.evaluate(async () => {
    const c = new OffscreenCanvas(320, 200);
    const x = c.getContext('2d')!;
    x.fillStyle = '#2F7D5B';
    x.fillRect(0, 0, 320, 200);
    return [...new Uint8Array(await (await c.convertToBlob()).arrayBuffer())];
  }));
  await attach({ name: 'shed.png', mimeType: 'image/png', buffer: png });
  await shot(sam, 'library-file-attached');
  await button(sam, 'Send').tap();
  await until(() => a.files.size === 1, 'stored');
  check([...a.files.values()][0]!.type === 'application/octet-stream', 'the server does not learn what it is');
  await attach({ name: 'plan.txt', mimeType: 'text/plain', buffer: Buffer.from('fix the hinge') });
  await sam.getByRole('textbox', { name: 'Message' }).fill('Here is the plan');
  await button(sam, 'Send').tap();
  await until(() => a.files.size === 2, 'second one');
  check(![...a.files.values()].some((f) => f.body.includes('hinge')), 'encrypted');

  const mara = await open({ as: 'mara', path: `/messages/${npubEncode(PEOPLE.sam.pubkey)}`, mode: 'perched' });
  await top(mara).getByText('Here is the plan').waitFor();
  await mara.locator('[data-bubble] img[data-loaded]').waitFor();
  await mara.waitForTimeout(400);
  await shot(mara, 'library-file-received');
  const [download] = await Promise.all([mara.waitForEvent('download'), button(mara, /^Save file\.txt/).tap()]);
  const { readFileSync } = await import('node:fs');
  check(readFileSync(await download.path(), 'utf8') === 'fix the hinge', 'the same file');
});

test('library: translation by the browser', async ({ browser, open, world, shot }) => {
  void browser;
  const page = await open({ as: 'sam' });
  await page.context().addInitScript(() => {
    Object.assign(globalThis, {
      LanguageDetector: { create: async () => ({ detect: async () => [{ detectedLanguage: 'nl', confidence: 1 }] }) },
      Translator: { availability: async () => 'available', create: async () => ({ translate: async (t: string) => t.toUpperCase() }) },
    });
  });
  await page.goto(page.url().replace(/\/(\?.*)?$/, '') + `${noteAt(world, 'starter')}?as=sam`);
  await page.getByText('Sourdough update').last().waitFor();
  await page.waitForTimeout(700);
  await menu(page, 'Translate');
  await page.getByText(/^SOURDOUGH UPDATE/).waitFor();
  await page.waitForTimeout(400);
  await shot(page, 'library-translate');
});
