/** The on-screen keyboard as an iPhone Home Screen app sees it: innerHeight shrinks with it, the page itself does not. */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { neventEncode, npubEncode } from 'nostr-tools/nip19';
import { PEOPLE } from '../mock-relay/seed.ts';
import { BASE, check, test, until } from './harness.ts';

const LEFT = 400;
const install = (page: any) =>
  page.addInitScript(() => {
    const w = window as any;
    const full = window.innerHeight;
    w.space = full;
    w.scrolls = 0;
    const real = window.scrollTo.bind(window) as (...a: any[]) => void;
    window.scrollTo = ((...a: any[]) => (w.scrolls++, real(...a))) as typeof window.scrollTo;
    Object.defineProperty(window, 'innerHeight', { get: () => w.space });
    Object.defineProperty(window.visualViewport!, 'height', { get: () => w.space });
    w.keyboard = (space: number, tell = true) => {
      w.space = space;
      if (tell) window.visualViewport!.dispatchEvent(new Event('resize'));
    };
  });

for (const mode of ['deck', 'perched'] as const)
  test(`keyboard: never covers what is being written, ${mode}`, async ({ open, world, shot }) => {
    const page = await open({ as: 'sam', mode });
    await page.waitForTimeout(1200);
    await install(page);
    for (const [name, path, label] of [
      ['chat', `/messages/${npubEncode(PEOPLE.mara.pubkey)}`, 'Message'],
      ['reply', `/n/${world.notes['snow']!.id}`, 'Your reply'],
      ['compose', '/compose', 'Note text'],
    ] as const) {
      await page.goto(BASE + path);
      const box = page.getByRole('textbox', { name: label });
      await box.waitFor();
      await page.waitForTimeout(600);
      await box.click();
      await page.evaluate((h: number) => (window as any).keyboard(h), LEFT);
      await until(async () => {
        const r = await box.boundingBox();
        return r.y >= 0 && (name === 'compose' ? r.y + 40 : r.y + r.height) <= LEFT;
      }, `${name}: the field is above the keyboard`);
      if (name !== 'compose') {
        const send = await page.locator('form button').last().boundingBox();
        check(send.y + send.height <= LEFT, `${name}: so is the button`);
        await box.fill('one\ntwo\nthree\nfour');
        const r = await box.boundingBox();
        check(r.y + r.height <= LEFT, `${name}: also when it grows`);
      }
      if (name === 'chat') {
        const end = await page.locator('[data-message]').last().boundingBox();
        check(end.y + end.height <= LEFT, 'the last message is in view');
      }
      await shot(page, `keyboard-${name}-${mode}`);
      await box.fill('');
      await box.evaluate((e: HTMLElement) => e.blur());
      await page.evaluate(() => (window as any).keyboard(844));
      await until(async () => (await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--kb'))) === '0px', `${name}: the room is given back`);
    }
  });

test('keyboard: a late or missing report is made up for', async ({ open, world }) => {
  const page = await open({ as: 'sam' });
  await page.waitForTimeout(1200);
  await install(page);
  await page.goto(`${BASE}/n/${world.notes['snow']!.id}`);
  const box = page.getByRole('textbox', { name: 'Your reply' });
  await box.waitFor();
  await box.click();
  // Shrinks without an event.
  await page.waitForTimeout(200);
  await page.evaluate((h: number) => (window as any).keyboard(h, false), LEFT);
  await until(async () => {
    const r = await box.boundingBox();
    return r.y + r.height <= LEFT;
  }, 'the field is above the keyboard');
  await box.evaluate((e: HTMLElement) => e.blur());
  await page.evaluate(() => (window as any).keyboard(844));
  await page.waitForTimeout(1200);
  // Nothing could be measured, and iOS moved the page to show the field: leave it there.
  await box.click();
  const before = await page.evaluate(() => {
    Object.defineProperty(window.visualViewport!, 'offsetTop', { get: () => 300, configurable: true });
    window.visualViewport!.dispatchEvent(new Event('scroll'));
    return (window as any).scrolls;
  });
  await page.waitForTimeout(1200);
  check((await page.evaluate(() => (window as any).scrolls)) === before, 'the page is not pushed back over the field');
});

/** A folding iPhone, closed: 466 by 678, of which the keyboard leaves about 310. */
for (const mode of ['deck', 'perched'] as const)
  test(`keyboard: every field in the app can be seen while writing, ${mode}`, async ({ open, world, shot }) => {
    const page = await open({ as: 'sam', mode });
    await page.setViewportSize({ width: 466, height: 678 });
    await page.waitForTimeout(1200);
    await install(page);
    const wrong: string[] = [];
    let seen = 0;
    const each = async (path: string, prepare?: () => Promise<unknown>) => {
      await page.goto(BASE + path);
      await page.waitForTimeout(900);
      await prepare?.();
      const fields = page.locator('textarea:visible, input:visible:not([type="file"], [readonly], [type="checkbox"])');
      const n = await fields.count();
      if (!n) wrong.push(`${path}: no field found`);
      for (let i = 0; i < n; i++) {
        const f = fields.nth(i);
        if (await f.evaluate((e: HTMLElement) => !!e.closest('[inert]') || getComputedStyle(e.closest('main') ?? e).visibility === 'hidden')) continue;
        seen++;
        await page.evaluate(() => ((document.activeElement as HTMLElement | null)?.blur(), (window as any).keyboard(678)));
        await page.waitForTimeout(150);
        await f.evaluate((e: HTMLElement) => e.focus({ preventScroll: true }));
        await page.evaluate(() => (window as any).keyboard(310));
        await page.waitForTimeout(250);
        const r = await f.boundingBox();
        const name = await f.evaluate((e: HTMLInputElement) => e.getAttribute('aria-label') ?? e.labels?.[0]?.textContent ?? e.placeholder);
        // Whatever is drawn on top must not be something else.
        const top = await f.evaluate((e: HTMLElement) => {
          const b = e.getBoundingClientRect();
          const at = document.elementFromPoint(b.left + 30, b.top + Math.min(18, b.height / 2));
          return !!at && (at === e || e.contains(at) || at.contains(e));
        });
        // The writing area of a new note is as tall as its sheet; its first lines count.
        if (r.y < 0 || r.y + Math.min(r.height, 60) > 310 || !top) wrong.push(`${path} ${name}: ${Math.round(r.y)} to ${Math.round(r.y + r.height)}${top ? '' : ', covered'}`);
        await shot(page, `field-${mode}-${path.split('?')[0]!.replace(/\W+/g, '-').slice(0, 14)}-${i}`);
      }
    };
    await each('/discover');
    await each('/search?q=');
    await each(`/messages/${npubEncode(PEOPLE.mara.pubkey)}`);
    await each('/messages/new');
    await each(`/n/${world.notes['snow']!.id}`);
    await each('/compose');
    await each(`/compose?reply=${neventEncode({ id: world.notes['snow']!.id })}`);
    await each('/you/edit');
    await each('/you/backup', () => page.getByRole('button', { name: /An encrypted file/ }).click());
    await each('/settings/connections');
    await each('/sign-in');
    await each('/sign-in/words');
    check(seen >= 14, `fields tried: ${seen}`);
    check(!wrong.length, wrong.join('; '));
  });
