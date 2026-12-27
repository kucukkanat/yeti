/* eslint-disable @typescript-eslint/no-explicit-any -- Playwright is installed globally, without types. */
import { execSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { preview, type PreviewServer } from 'vite';
import { MockRelay } from '../mock-relay/relay.ts';
import { ADDRESS, buildWorld, PEOPLE, type World } from '../mock-relay/seed.ts';

const root = execSync('npm root -g').toString().trim();
const { chromium } = createRequire(`${root}/`)('playwright') as { chromium: any };

/** Set these to run beside someone else: E2E_PORT, E2E_RELAYS (two ports), E2E_DIST, E2E_SHOTS. */
const env = process.env;
const PORT = Number(env['E2E_PORT'] ?? 4173);
const RELAYS = (env['E2E_RELAYS'] ?? '7777,7778').split(',').map(Number) as [number, number];
/** The mock build lives in the same sub-folder as the real site. */
export const BASE = `http://localhost:${PORT}/yeti`;
export const SHOTS = env['E2E_SHOTS'] ?? 'tests/e2e/shots';

export interface Ctx {
  browser: any;
  a: MockRelay;
  b: MockRelay;
  world: World;
  /** Opens a phone-sized page. `as` signs in as a sample person. Fails the test on console errors. */
  open(o?: { as?: string; path?: string; dark?: boolean; mode?: 'deck' | 'perched'; desktop?: boolean }): Promise<any>;
  shot(page: any, name: string): Promise<void>;
}
type Test = { name: string; run(c: Ctx): Promise<void> };
const tests: Test[] = [];
/** Tests run one after another against freshly seeded relays. */
export const test = (name: string, run: (c: Ctx) => Promise<void>) => tests.push({ name, run });

export function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
export async function until(f: () => unknown, message: string, ms = 6000) {
  const end = Date.now() + ms;
  while (!(await f())) {
    if (Date.now() > end) throw new Error(`Timed out: ${message}`);
    await new Promise((r) => setTimeout(r, 40));
  }
}

/** A finger. Points are [x, y]; `ms` is the time between moves. */
export async function touch(page: any) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: string, p?: [number, number], at?: number) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: p[0], y: p[1] }] : [], ...(at ? { timestamp: at / 1000 } : {}) });
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  return {
    down: (x: number, y: number) => send('touchStart', [x, y]),
    move: (x: number, y: number) => send('touchMove', [x, y]),
    up: () => send('touchEnd'),
    async drag(from: [number, number], to: [number, number], { steps = 10, ms = 16, release = true, pause = 0 } = {}) {
      // Each touch says when it was meant to happen: on a busy machine they arrive late, and a flick would become a slow drag.
      const t0 = Date.now();
      await send('touchStart', from, t0);
      for (let i = 1; i <= steps; i++) {
        await send('touchMove', [from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps], t0 + i * ms);
        await wait(ms);
      }
      if (pause) await wait(pause);
      if (release) await send('touchEnd', undefined, t0 + (steps + 1) * ms + pause);
    },
  };
}

export async function runAll(only?: string) {
  mkdirSync(SHOTS, { recursive: true });
  const server: PreviewServer = await preview({ mode: 'mock', build: { outDir: env['E2E_DIST'] ?? 'dist-mock' }, preview: { port: PORT }, logLevel: 'error' });
  const browser = await chromium.launch(env['E2E_CHANNEL'] ? { channel: env['E2E_CHANNEL'] } : {});
  let failed = 0;
  for (const t of tests.filter((x) => !only || x.name.includes(only))) {
    const a = await new MockRelay({ port: RELAYS[0] }).start();
    const b = await new MockRelay({ port: RELAYS[1] }).start();
    const world = buildWorld({ a: a.url, b: b.url, media: `http://localhost:${RELAYS[0]}` });
    world.a.forEach((e) => a.add(e));
    world.b.forEach((e) => b.add(e));
    const errors: string[] = [];
    const contexts: any[] = [];
    const ctx: Ctx = {
      browser, a, b, world,
      async open({ as, path = '/', dark = false, mode = 'deck', desktop = false } = {}) {
        const context = await browser.newContext({
          viewport: desktop ? { width: 1280, height: 800 } : { width: 390, height: 844 },
          deviceScaleFactor: 2, isMobile: !desktop, hasTouch: !desktop, colorScheme: dark ? 'dark' : 'light',
        });
        contexts.push(context);
        // Websites that confirm the addresses of the sample people. Nothing is asked outside.
        await context.route('**/.well-known/nostr.json*', (r: any) => {
          const u = new URL(r.request().url());
          const name = u.searchParams.get('name') ?? '_';
          const id = Object.keys(ADDRESS).find((k) => ADDRESS[k] === `${name}@${u.host}`) as keyof typeof PEOPLE | undefined;
          return r.fulfill({ json: { names: id ? { [name]: PEOPLE[id].pubkey } : {} }, headers: { 'access-control-allow-origin': '*' } });
        });
        await context.addInitScript((m: string) => {
          if (!localStorage.getItem('yeti:prefs')) localStorage.setItem('yeti:prefs', JSON.stringify({ feedMode: m }));
        }, mode);
        const page = await context.newPage();
        page.setDefaultTimeout(8000);
        page.on('pageerror', (e: Error) => errors.push(e.message));
        page.on('console', (m: any) => {
          if (m.type() === 'error' && !/WebSocket connection|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION/.test(m.text()) && !(/ERR_FAILED/.test(m.text()) && /\/mascot\//.test(m.location()?.url ?? ''))) errors.push(`${m.text()} ${m.location()?.url ?? ''}`);
        });
        await page.goto(BASE + path + (as ? `${path.includes('?') ? '&' : '?'}as=${as}` : ''));
        return page;
      },
      shot: async (page, name) => {
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(150);
        await page.screenshot({ path: `${SHOTS}/${name}.png` });
      },
    };
    const started = Date.now();
    try {
      await t.run(ctx);
      if (errors.length) throw new Error(`Console errors:\n    ${errors.join('\n    ')}`);
      console.log(`  ok    ${t.name} (${Date.now() - started} ms)`);
    } catch (e) {
      failed++;
      console.log(`  FAIL  ${t.name}\n    ${(e as Error).message}`);
      const page = contexts.at(-1)?.pages()[0];
      await page?.screenshot({ path: `${SHOTS}/FAIL-${t.name.replace(/\W+/g, '-')}.png` }).catch(() => undefined);
      if (errors.length) console.log(`    ${errors.join('\n    ')}`);
    }
    for (const c of contexts) await c.close();
    await a.stop();
    await b.stop();
  }
  await browser.close();
  await server.close();
  console.log(failed ? `\n${failed} failed` : '\nAll passed');
  process.exit(failed ? 1 : 0);
}
