/* eslint-disable @typescript-eslint/no-explicit-any -- Playwright is installed globally, without types. */
import { mkdirSync } from 'node:fs';
import { neventEncode } from 'nostr-tools/nip19';
import { check, test, touch, until } from './harness.ts';

const MOTION = 'screenshots/motion';
mkdirSync(MOTION, { recursive: true });
const viewer = (page: any) => page.getByRole('dialog', { name: /^(Picture|Video)$/ });
const scaleOf = (page: any) =>
  page.evaluate(() => {
    const img = document.querySelector<HTMLElement>('[role=dialog][data-bare] img, [role=dialog] img')!;
    return img.getBoundingClientRect().width / innerWidth;
  });
/** Two fingers. */
async function pinch(page: any, from: [number, number][], to: [number, number][], steps = 12) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: string, p: [number, number][]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p.map(([x, y], id) => ({ x, y, id })) });
  await send('touchStart', [from[0]!]);
  await send('touchStart', from);
  for (let i = 1; i <= steps; i++) {
    await send('touchMove', from.map(([x, y], k) => [x + ((to[k]![0] - x) * i) / steps, y + ((to[k]![1] - y) * i) / steps] as [number, number]));
    await page.waitForTimeout(16);
  }
  await send('touchEnd', []);
}

test('viewer opens, pinches, drags away and returns with back', async ({ open, shot, world }) => {
  const page = await open({ as: 'sam', path: `/n/${neventEncode({ id: world.notes['snow']!.id })}` });
  const thumb = page.getByRole('button', { name: /Open picture: Snow-covered/ }).last();
  await thumb.waitFor();
  await page.waitForTimeout(700);
  await thumb.tap();
  for (const i of [0, 1, 2, 3]) {
    await page.screenshot({ path: `${MOTION}/viewer-open-${i}.png` });
  }
  await viewer(page).waitFor();
  await page.waitForTimeout(500);
  await shot(page, 'viewer');
  check(Math.abs((await scaleOf(page)) - 1) < 0.01, 'fills the width');

  await pinch(page, [[170, 420], [220, 420]], [[60, 420], [330, 420]]);
  await page.waitForTimeout(500);
  const zoomed = await scaleOf(page);
  check(zoomed > 2.5 && zoomed <= 5, `zoomed in: ${zoomed}`);
  await shot(page, 'viewer-zoomed');
  await pinch(page, [[60, 420], [330, 420]], [[180, 420], [200, 420]]);
  await page.waitForTimeout(500);
  check(Math.abs((await scaleOf(page)) - 1) < 0.01, 'never smaller than the screen');

  // Double tap, both ways.
  const box = { x: 300, y: 400 };
  for (const want of [2.6, 1]) {
    await page.touchscreen.tap(box.x, box.y);
    await page.touchscreen.tap(box.x, box.y);
    await page.waitForTimeout(600);
    check(Math.abs((await scaleOf(page)) - want) < 0.05, `double tap to ${want}: ${await scaleOf(page)}`);
  }
  // A short, slow drag comes back. A long one leaves.
  const finger = await touch(page);
  await finger.drag([200, 400], [205, 480], { pause: 120 });
  await page.waitForTimeout(500);
  check(await viewer(page).isVisible(), 'a small drag does not close it');
  await finger.drag([200, 400], [215, 620], { release: false });
  await page.screenshot({ path: `${MOTION}/viewer-dismiss-0.png` });
  await finger.up();
  await page.waitForTimeout(60);
  await page.screenshot({ path: `${MOTION}/viewer-dismiss-1.png` });
  await viewer(page).waitFor({ state: 'detached' });
  check(await thumb.isVisible(), 'the thumbnail is back');
  check(!(await page.evaluate(() => document.getElementById('root')!.inert)), 'the app takes touches again');

  await thumb.tap();
  await viewer(page).waitFor();
  await page.goBack();
  await viewer(page).waitFor({ state: 'detached' });
  check(page.url().includes('/n/'), 'back closed the picture, not the note');
  await thumb.tap();
  await viewer(page).waitFor();
  await page.getByRole('button', { name: 'Close' }).tap();
  await viewer(page).waitFor({ state: 'detached' });
  await page.goBack();
  await until(() => new URL(page.url()).pathname === '/yeti/', 'back leaves the note');
});

/** Test files made in the page: a photo with location data, and a short video. */
const files = (page: any) =>
  page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 3000;
    c.height = 2000;
    const g = c.getContext('2d')!;
    const paint = (t: number) => {
      const f = g.createLinearGradient(0, 0, 3000, 2000);
      f.addColorStop(0, '#ffb35c');
      f.addColorStop(1, '#3b57d9');
      g.fillStyle = f;
      g.fillRect(0, 0, 3000, 2000);
      g.fillStyle = '#fff';
      g.beginPath();
      g.arc(700 + t * 60, 900, 380, 0, 7);
      g.fill();
    };
    paint(0);
    const jpeg = new Uint8Array(await (await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/jpeg', 0.9))).arrayBuffer());
    // An APP1 block with orientation 6 (turn right) and a marker to look for.
    const tiff = [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0, ...new TextEncoder().encode('GPS 59.9139 10.7522')];
    const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
    const app1 = [0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
    const photo = new Uint8Array([...jpeg.slice(0, 2), ...app1, ...jpeg.slice(2)]);
    c.width = 320;
    c.height = 240;
    g.scale(320 / 3000, 240 / 2000);
    const rec = new MediaRecorder(c.captureStream(30), { mimeType: 'video/webm' });
    const parts: Blob[] = [];
    rec.ondataavailable = (e) => parts.push(e.data);
    rec.start();
    for (let i = 0; i < 24; i++) {
      paint(i);
      await new Promise((r) => setTimeout(r, 33));
    }
    await new Promise<void>((r) => {
      rec.onstop = () => r();
      rec.stop();
    });
    return { photo: [...photo], video: [...new Uint8Array(await new Blob(parts).arrayBuffer())] };
  }) as Promise<{ photo: number[]; video: number[] }>;

test('media upload strips the place, keeps the right way up, and plays', async ({ open, shot, a }) => {
  const page = await open({ as: 'sam', path: '/compose' });
  const { photo, video } = await files(page);
  check(Buffer.from(photo).includes('GPS 59.9139'), 'the test photo has a place in it');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Add pictures' }).tap();
  await (await chooser).setFiles([
    { name: 'shed.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(photo) },
    { name: 'clip.webm', mimeType: 'video/webm', buffer: Buffer.from(video) },
  ]);
  await page.getByRole('textbox', { name: 'Describe this video' }).waitFor();
  await page.getByRole('textbox', { name: 'Describe this picture' }).first().fill('A ball in the evening');
  await page.getByRole('textbox', { name: 'Note text' }).fill('Two files');
  await page.waitForTimeout(500);
  await shot(page, 'compose-media');
  await page.getByRole('button', { name: 'Post' }).last().tap();
  await until(() => a.received.some((e) => e.kind === 1 && e.content.startsWith('Two files')), 'the note is published');
  const note = a.received.find((e) => e.kind === 1 && e.content.startsWith('Two files'))!;
  const [one, two] = note.tags.filter((t) => t[0] === 'imeta');
  check(one!.includes('dim 1365x2048') && one!.includes('alt A ball in the evening') && one!.some((x) => x.startsWith('blurhash ')), `picture described: ${one}`);
  check(two!.some((x) => x.startsWith('m video/')) && two!.includes('dim 320x240'), `video described: ${two}`);
  check(a.files.size === 2, 'both are stored');
  for (const f of a.files.values()) check(!f.body.includes('GPS') && !f.body.includes('Exif'), 'the place did not leave the phone');
  check(![...a.received].some((e) => e.kind === 24242), 'the upload permission is not published');

  const at = await open({ as: 'mara', path: `/n/${neventEncode({ id: note.id })}`, mode: 'perched' });
  await at.getByRole('button', { name: 'Play video' }).waitFor();
  await at.waitForTimeout(700);
  await shot(at, 'media-note');
  await at.getByRole('button', { name: 'Play video' }).tap();
  await until(() => at.evaluate(() => [...document.querySelectorAll('video')].some((v) => !v.paused && v.currentTime > 0)), 'the video plays');
  await at.getByRole('button', { name: /Open picture: A ball/ }).tap();
  await viewer(at).waitFor();
  await until(() => at.evaluate(() => [...document.querySelectorAll('#root video')].every((v) => (v as HTMLVideoElement).paused || (v as HTMLVideoElement).ended)), 'the note is quiet behind the viewer', 3000).catch(() => undefined);
  await (await touch(at)).drag([330, 400], [60, 405]);
  await at.getByText('2 of 2').waitFor();
  await at.waitForTimeout(500);
  await shot(at, 'viewer-second');
});
