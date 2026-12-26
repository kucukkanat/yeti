/* eslint-disable @typescript-eslint/no-explicit-any -- Playwright is installed globally, without types. */
import { mkdirSync } from 'node:fs';
import { wrapEvent } from 'nostr-tools/nip59';
import { finalizeEvent, generateSecretKey } from 'nostr-tools/pure';
import { PEOPLE, type PersonId } from '../mock-relay/seed.ts';
import { check, test, touch, until, type Ctx } from './harness.ts';

const now = () => Math.floor(Date.now() / 1000);
const dm = (from: PersonId, to: PersonId, content: string, ago = 0) =>
  wrapEvent({ kind: 14, created_at: now() - ago, content, tags: [['p', PEOPLE[to].pubkey]] }, PEOPLE[from].sk, PEOPLE[to].pubkey);
const bubbles = (page: any): Promise<string[]> => page.locator('[data-bubble]').allTextContents();
const scroller = '[role=log]';
const write = async (page: any, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text);
  await page.getByRole('button', { name: 'Send', exact: true }).tap();
};
/** What the phone does when the keyboard slides up: the visible part of the page gets shorter. */
const keyboard = (page: any, height: number) =>
  page.evaluate((h: number) => {
    Object.defineProperty(visualViewport, 'height', { configurable: true, get: () => innerHeight - h });
    visualViewport!.dispatchEvent(new Event('resize'));
  }, height);
const top = async (page: any, sel: string) => (await page.locator(sel).last().boundingBox()).y as number;

test('messages: list, unread, chat, both sides', async ({ open, shot, a }: Ctx) => {
  const sam = await open({ as: 'sam', path: '/' });
  await until(async () => (await sam.getByRole('button', { name: /Messages/ }).count()) + (await sam.getByRole('link', { name: /Messages/ }).count()) > 0, 'tab bar');
  await sam.goto(sam.url().replace(/\/$/, '') + '/messages');
  await sam.getByText('Bring gloves and something warm to drink.').waitFor();
  await sam.getByText('Mara Lindqvist').waitFor();
  await shot(sam, 'messages-list');
  check((await sam.getByRole('img', { name: '1 unread' }).count()) === 2, 'Mara and June are unread');

  await sam.getByText('Mara Lindqvist').tap();
  await until(async () => (await bubbles(sam)).length === 3, 'three messages');
  await sam.waitForTimeout(600);
  await shot(sam, 'messages-chat');

  const mara = await open({ as: 'mara', path: '/messages', mode: 'perched' });
  await mara.getByText('Sam Rivera').tap();
  await until(async () => (await bubbles(mara)).length === 3, 'same conversation');

  await write(sam, 'I have gloves');
  check((await bubbles(sam)).at(-1) === 'I have gloves', 'shows at once');
  await write(sam, 'And soup');
  await until(async () => (await bubbles(mara)).join('|').endsWith('I have gloves|And soup'), 'arrives in order');
  await sam.getByText('Sent', { exact: true }).waitFor();
  await write(mara, '🧤🍲');
  await until(async () => (await bubbles(sam)).at(-1) === '🧤🍲', 'answer arrives');
  await mara.waitForTimeout(500);
  await shot(sam, 'messages-chat-after');
  await shot(mara, 'messages-chat-perched');
  for (const e of a.received.filter((x) => x.kind === 1059)) check(!JSON.stringify(e).includes(PEOPLE.sam.pubkey) || e.tags[0]![1] === PEOPLE.sam.pubkey, 'sender is hidden');

  await sam.goBack();
  await sam.waitForTimeout(600);
  check((await sam.getByRole('img', { name: '1 unread' }).count()) === 1, 'only June is unread');
  await sam.reload();
  await sam.getByText('🧤🍲').waitFor();
  const disk = await sam.evaluate(async () => {
    const out: string[] = [];
    const seen = (v: unknown): string => (v instanceof ArrayBuffer ? new TextDecoder().decode(v) : ArrayBuffer.isView(v) ? new TextDecoder().decode(v) : v && typeof v === 'object' ? Object.values(v).map(seen).join(' ') : String(v));
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise<IDBDatabase>((r) => (indexedDB.open(name!).onsuccess = (e) => r((e.target as IDBOpenDBRequest).result)));
      for (const s of db.objectStoreNames) out.push(seen(await new Promise((r) => (db.transaction(s).objectStore(s).getAll().onsuccess = (e) => r((e.target as IDBRequest).result)))));
      db.close();
    }
    return out.join('\n') + JSON.stringify(localStorage);
  });
  check(disk.length > 1000 && !disk.includes('soup') && !disk.includes('gloves and'), 'nothing readable on disk');
});

test('messages: requests stay apart, accept and delete', async ({ open, shot, a }: Ctx) => {
  a.add(dm('noor', 'sam', `Hello Sam. Do you want honey? ${a.url.replace('ws:', 'http:')}/media/mug.svg`, 600));
  a.add(dm('pim', 'sam', 'The fog is back.', 60));
  const page = await open({ as: 'sam', path: '/messages' });
  await page.getByText('2 message requests').waitFor();
  check((await page.getByText('The fog is back.').count()) === 0, 'not in the list');
  await shot(page, 'messages-requests-row');
  await page.getByText('2 message requests').tap();
  await page.waitForTimeout(600);
  await page.getByText('Noor Haddad', { exact: true }).tap();
  await page.getByRole('button', { name: 'Accept' }).waitFor();
  await page.waitForTimeout(600);
  check((await page.locator(`${scroller} img`).count()) === 0, 'no picture is loaded for a stranger');
  check((await page.getByRole('textbox', { name: 'Message' }).count()) === 0, 'no composer yet');
  await shot(page, 'messages-request');
  await page.getByRole('button', { name: 'Accept' }).tap();
  await page.getByRole('textbox', { name: 'Message' }).waitFor();
  check((await page.locator(`${scroller} [data-bubble] img`).count()) === 1, 'picture shows after accepting');
  await page.goBack();
  await page.waitForTimeout(600);
  await page.getByRole('link', { name: /Pim de Wit The fog/ }).tap();
  await page.getByRole('button', { name: 'Delete', exact: true }).tap();
  await page.getByText('No requests').waitFor();
  await page.goBack();
  await page.getByText('Noor Haddad').waitFor();
  await page.waitForTimeout(500);
  check((await page.getByText(/message request/).count()) === 0, 'no requests left');
  await page.reload();
  await page.getByText('Noor Haddad').waitFor();
  await page.waitForTimeout(800);
  check((await page.getByText(/message request/).count()) === 0, 'still none after a restart');
});

test('messages: offline, failure and retry', async ({ open, shot, a, b }: Ctx) => {
  const page = await open({ as: 'sam', path: '/messages' });
  await page.getByText('Mara Lindqvist').tap();
  await until(async () => (await bubbles(page)).length === 3, 'conversation');
  await page.waitForTimeout(500);
  await page.context().setOffline(true);
  a.dropConnections();
  b.dropConnections();
  await write(page, 'Written in a tunnel');
  await page.getByText('Will be sent when you are online').waitFor();
  await shot(page, 'messages-offline');
  await page.reload().catch(() => undefined);
  await page.context().setOffline(false);
  if (!(await page.locator('[data-bubble]', { hasText: 'Written in a tunnel' }).count())) await page.reload();
  await page.locator('[data-bubble]', { hasText: 'Written in a tunnel' }).waitFor();
  await until(() => a.received.filter((e) => e.kind === 1059).length >= 2, 'sent once online', 15000);
  await page.getByText('Sent', { exact: true }).waitFor();

  a.options.refuse = (e) => (e.kind === 1059 ? 'blocked: no' : null);
  await write(page, 'Refused');
  await page.getByText('Not sent. Tap to try again').waitFor();
  await page.waitForTimeout(400);
  await shot(page, 'messages-failed');
  delete a.options.refuse;
  await page.getByText('Not sent. Tap to try again').tap();
  await page.getByText('Sent', { exact: true }).waitFor();
  check((await bubbles(page)).filter((t) => t === 'Refused').length === 1, 'one bubble');
});

test('messages: keyboard, history and new messages while reading back', async ({ open, shot, a }: Ctx) => {
  for (let i = 0; i < 130; i++) a.add(dm('otto', 'sam', `Radio ${i}`, 100000 - i * 600));
  const page = await open({ as: 'sam', path: '/messages' });
  await page.getByText('Otto Brandt').tap();
  await page.locator('[data-bubble]', { hasText: 'Radio 129' }).waitFor();
  await page.waitForTimeout(600);
  const input = 'textarea[aria-label=Message]';
  const before = await top(page, input);
  const lastBefore = await top(page, '[data-bubble]');
  await keyboard(page, 336);
  await page.waitForTimeout(100);
  const moved = before - (await top(page, input));
  check(moved > 320 && moved < 345, `composer rides on the keyboard (${moved})`);
  check(Math.abs(lastBefore - (await top(page, '[data-bubble]')) - moved) < 2, 'the last message stays above it');
  await shot(page, 'messages-keyboard');
  await keyboard(page, 0);

  const t = await touch(page);
  await t.drag([200, 300], [205, 640], { steps: 12 });
  await page.waitForTimeout(900);
  const y = () => page.evaluate(() => { const n = [...document.querySelectorAll('[data-bubble]')].find((x) => x.getBoundingClientRect().top > 200)!; return [n.textContent, n.getBoundingClientRect().top]; });
  const [text, at] = await y();
  a.add(dm('otto', 'sam', 'It hums again'));
  await page.getByRole('button', { name: '1 new message' }).waitFor();
  const [text2, at2] = await y();
  check(text === text2 && Math.abs(at - at2) < 2, `reading position holds (${text} ${at} ${text2} ${at2})`);
  await page.waitForTimeout(400);
  await shot(page, 'messages-pill');
  // All the way up: earlier messages join without a jump, until the first one.
  for (let i = 0; i < 12; i++) {
    await page.locator(scroller).evaluate((el: HTMLElement) => (el.scrollTop = -el.scrollHeight));
    await page.waitForTimeout(60);
  }
  check((await bubbles(page)).length === 133, `whole history (${(await bubbles(page)).length})`);
  await page.getByRole('button', { name: '1 new message' }).tap();
  await until(() => page.locator(scroller).evaluate((el: HTMLElement) => Math.abs(el.scrollTop) < 2), 'back at the end');
  await until(async () => (await page.getByRole('button', { name: '1 new message' }).count()) === 0, 'pill leaves');

  // Back by swiping over the messages, half way first.
  await t.drag([60, 400], [240, 405], { release: false });
  await shot(page, 'messages-swipe');
  await t.up();
  await until(async () => (await page.locator(scroller).count()) === 0, 'swipe closes the conversation');
});

test('messages: new message sheet', async ({ open, shot, a }: Ctx) => {
  const page = await open({ as: 'sam', path: '/messages' });
  await page.getByText('Mara Lindqvist').waitFor();
  await page.getByRole('button', { name: 'New message' }).tap();
  await page.getByRole('searchbox').waitFor();
  await page.getByText('Ines Novak').waitFor();
  await page.waitForTimeout(600);
  await shot(page, 'messages-new');
  await page.getByRole('searchbox').fill('lena');
  await page.getByText('More people').waitFor();
  await shot(page, 'messages-new-search');
  await page.getByText('Lena Fischer').tap();
  await page.getByText('Say hello to Lena Fischer').waitFor();
  await until(async () => (await page.getByRole('dialog').count()) === 0, 'sheet is gone');
  await page.waitForTimeout(500);
  await shot(page, 'messages-empty-chat');
  // Unfinished text is still there next time.
  await page.getByRole('textbox', { name: 'Message' }).fill('Do atoms');
  await page.goBack();
  await page.waitForTimeout(600);
  check(new URL(page.url()).pathname.endsWith('/messages'), 'back leads to the list');
  await page.getByRole('button', { name: 'New message' }).tap();
  await page.getByRole('searchbox').fill('lena');
  await page.getByText('Lena Fischer').tap();
  await until(async () => (await page.getByRole('textbox', { name: 'Message' }).inputValue()) === 'Do atoms', 'draft kept');
  await page.goBack();
  await page.waitForTimeout(600);

  const stranger = generateSecretKey();
  const e = finalizeEvent({ kind: 0, created_at: now(), tags: [], content: JSON.stringify({ name: 'Vera Quiet' }) }, stranger);
  a.add(e);
  await page.getByRole('button', { name: 'New message' }).tap();
  await page.getByRole('searchbox').fill('vera');
  await page.getByText('Vera Quiet').tap();
  await page.getByText('Vera Quiet cannot receive private messages yet.', { exact: false }).waitFor();
  await page.waitForTimeout(600);
  await shot(page, 'messages-unreachable');
  a.add(finalizeEvent({ kind: 10050, created_at: now(), tags: [['relay', a.url]], content: '' }, stranger));
  await page.getByRole('button', { name: 'Check again' }).tap();
  await page.getByRole('textbox', { name: 'Message' }).waitFor();
});

test('messages: bubbles in motion', async ({ open }: Ctx) => {
  mkdirSync('screenshots/motion', { recursive: true });
  const page = await open({ as: 'sam', path: '/messages' });
  await page.getByText('Mara Lindqvist').tap();
  await until(async () => (await bubbles(page)).length === 3, 'conversation');
  await page.waitForTimeout(600);
  // The transform is sampled on every frame, because screenshots are too slow to catch a spring.
  await page.evaluate(() => {
    const seen: string[] = ((window as any).__seen = []);
    const loop = () => {
      const b = [...document.querySelectorAll<HTMLElement>('[data-bubble]')].at(-1)!;
      if (b.textContent === 'Quick') seen.push(b.style.transform);
      if (seen.length < 90) requestAnimationFrame(loop);
    };
    loop();
  });
  await write(page, 'Quick');
  for (let i = 0; i < 6; i++) await page.screenshot({ path: `screenshots/motion/messages-send-${i}.png`, clip: { x: 0, y: 380, width: 390, height: 464 } });
  // A second one while the first still moves.
  await write(page, 'And again');
  await page.waitForTimeout(1500);
  const seen: string[] = await page.evaluate(() => (window as any).__seen);
  check(seen.some((t) => t.includes('scale')), 'the bubble springs in');
  const rest: string[] = await page.locator('[data-bubble]').evaluateAll((all: HTMLElement[]) => all.map((b) => b.style.transform + b.style.opacity));
  check(rest.every((t) => !t), `everything comes to rest (${rest.join('|')})`);
  // Held still, a message offers its options.
  const box = await page.locator('[data-bubble]').first().boundingBox();
  const t = await touch(page);
  await t.down(box.x + 40, box.y + 20);
  await page.getByText('Copy text').waitFor();
  await t.up();

  const calm = await open({ as: 'mara', path: '/messages' });
  await calm.emulateMedia({ reducedMotion: 'reduce' });
  await calm.getByText('Sam Rivera').tap();
  await write(calm, 'Still');
  check(!(await calm.locator('[data-bubble]').last().evaluate((b: HTMLElement) => b.style.transform)), 'no movement when motion is reduced');
});

test('messages: a group someone else started', async ({ open, shot, a }: Ctx) => {
  const both = ['sam', 'june'] as const;
  const message = (from: PersonId, content: string, ago: number) => {
    const m = { kind: 14, created_at: now() - ago, content, tags: [...both, 'mara' as const].filter((p) => p !== from).map((p) => ['p', PEOPLE[p].pubkey]) };
    for (const p of both) a.add(wrapEvent(m, PEOPLE[from].sk, PEOPLE[p].pubkey));
  };
  message('mara', 'Shed crew, eight on Saturday?', 90);
  message('june', 'I will draw the hinge.', 60);
  const [sam, june] = [await open({ as: 'sam', path: '/messages' }), await open({ as: 'june', path: '/messages' })];
  for (const p of [sam, june]) {
    await p.getByRole('link', { name: /I will draw the hinge/ }).tap();
    await until(async () => (await bubbles(p)).length === 2, 'only the group messages');
  }
  await write(sam, 'I bring soup');
  await until(async () => (await bubbles(june)).at(-1) === 'I bring soup', 'everyone gets it');
  await sam.waitForTimeout(600);
  await shot(sam, 'messages-group');
  await june.goBack();
  await sam.goBack();
  await sam.waitForTimeout(600);
  check((await sam.getByRole('link', { name: /Bring gloves/ }).count()) === 1, 'the conversation with Mara is untouched');
  await shot(sam, 'messages-group-list');
});

test('messages: options, themes and desktop', async ({ open, shot, a }: Ctx) => {
  for (const mode of ['deck', 'perched'] as const) {
    const page = await open({ as: 'sam', path: '/messages', mode, dark: true });
    await page.getByText('Mara Lindqvist').waitFor();
    await page.waitForTimeout(500);
    await shot(page, `messages-list-${mode}-dark`);
    await page.getByText('Mara Lindqvist').tap();
    await page.waitForTimeout(700);
    await shot(page, `messages-chat-${mode}-dark`);
  }
  const light = await open({ as: 'sam', path: '/messages', mode: 'perched' });
  await light.getByText('Mara Lindqvist').waitFor();
  await light.waitForTimeout(400);
  await shot(light, 'messages-list-perched');
  // A person who used another app before: no private address yet.
  for (const [id, e] of a.events) if (e.kind === 10050 && e.pubkey === PEOPLE.lena.pubkey) a.events.delete(id);
  const lena = await open({ as: 'lena', path: '/messages' });
  await lena.getByRole('button', { name: 'Turn on messages' }).waitFor();
  await lena.waitForTimeout(300);
  await shot(lena, 'messages-turn-on');
  await lena.getByRole('button', { name: 'Turn on messages' }).tap();
  await until(() => [...a.events.values()].some((e) => e.kind === 10050 && e.pubkey === PEOPLE.lena.pubkey), 'address published');
  await until(async () => (await lena.getByRole('button', { name: 'Turn on messages' }).count()) === 0, 'card leaves');

  const desk = await open({ as: 'sam', path: '/messages', desktop: true });
  await desk.getByText('Mara Lindqvist').click();
  await desk.getByRole('textbox', { name: 'Message' }).click();
  await desk.keyboard.type('Typed on a keyboard');
  await desk.keyboard.press('Enter');
  await until(async () => (await bubbles(desk)).at(-1) === 'Typed on a keyboard', 'return sends');
  await desk.waitForTimeout(500);
  await shot(desk, 'messages-desktop');
  await desk.getByRole('button', { name: 'Conversation options' }).click();
  await desk.getByText('Delete conversation').waitFor();
  await desk.waitForTimeout(500);
  await shot(desk, 'messages-options');
  await desk.getByText('Delete conversation').click();
  await until(async () => (await desk.locator(scroller).count()) === 0, 'leaves the conversation');
  await until(async () => (await desk.getByText('Mara Lindqvist').count()) === 0, 'row is gone');
});
