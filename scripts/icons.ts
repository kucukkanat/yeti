/** Renders the PNG icons from public/icon.svg. Run after changing it: node scripts/icons.ts */
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const root = execSync('npm root -g').toString().trim();
const { chromium } = createRequire(`${root}/`)('playwright') as { chromium: { launch(): Promise<any> } }; // eslint-disable-line @typescript-eslint/no-explicit-any
const svg = readFileSync('public/icon.svg', 'utf8');
const square = svg.replace(' rx="112"', '');
const browser = await chromium.launch();
for (const [file, size, source] of [['icon-192.png', 192, svg], ['icon-512.png', 512, svg], ['icon-maskable-512.png', 512, square], ['apple-touch-icon.png', 180, square]] as const) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>body{margin:0}svg{display:block;width:100vw;height:100vh}</style>${source}`);
  writeFileSync(`public/${file}`, await page.screenshot({ omitBackground: true }));
}
await browser.close();
