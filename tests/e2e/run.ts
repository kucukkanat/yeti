/** npm run e2e, or node tests/e2e/run.ts <part of a name> after building. Every *.e2e.ts file in this folder is included. */
import { readdirSync } from 'node:fs';
import { runAll } from './harness.ts';

for (const f of readdirSync(import.meta.dirname).filter((n) => n.endsWith('.e2e.ts')).sort()) await import(`./${f}`);
await runAll(process.argv[2]);
