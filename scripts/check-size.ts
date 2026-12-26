/** Fails the build when the JavaScript needed for the first screen grows past the budget. */
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const BUDGET = 170;
interface Chunk { file: string; imports?: string[]; isEntry?: boolean }
const manifest = JSON.parse(readFileSync('dist/.vite/manifest.json', 'utf8')) as Record<string, Chunk>;
const seen = new Set<string>();
const visit = (key: string) => {
  if (seen.has(key)) return;
  seen.add(key);
  manifest[key]!.imports?.forEach(visit);
};
Object.entries(manifest).filter(([, c]) => c.isEntry).forEach(([k]) => visit(k));
let total = 0;
for (const k of seen) {
  const size = gzipSync(readFileSync(`dist/${manifest[k]!.file}`)).length / 1024;
  total += size;
  console.log(`${size.toFixed(1).padStart(7)} KB  ${manifest[k]!.file}`);
}
console.log(`${total.toFixed(1).padStart(7)} KB  first-load JavaScript, gzip (budget ${BUDGET})`);
if (total > BUDGET) process.exit(1);
