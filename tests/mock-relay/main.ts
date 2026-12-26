/**
 * Two local relays with sample people. Usage:
 *   npm run relay                     relays on 7777 and 7778
 *   npm run relay -- --live           also posts two new notes after 15 s, then one every minute
 *   npm run relay -- --latency 300    slow network
 *   npm run relay -- --log            print traffic
 */
import { MockRelay } from './relay.ts';
import { buildWorld, credentials, LATER, signLater } from './seed.ts';

const has = (f: string) => process.argv.includes(`--${f}`);
const value = (f: string) => process.argv[process.argv.indexOf(`--${f}`) + 1];
const common = { latency: has('latency') ? Number(value('latency')) : 0, log: has('log') };

const a = await new MockRelay({ port: 7777, ...common }).start();
const b = await new MockRelay({ port: 7778, ...common }).start();
const world = buildWorld({ a: a.url, b: b.url, media: 'http://localhost:7777' });
world.a.forEach((e) => a.add(e));
world.b.forEach((e) => b.add(e));

console.log(`Relays: ${a.url} (${a.events.size} events), ${b.url} (${b.events.size} events)\n`);
for (const c of credentials()) console.log(`${c.id.padEnd(6)}${c.name.padEnd(18)}${c.nsec}`);
console.log('\nOpen http://localhost:5173/?as=sam in mock mode to sign in as Sam.');

if (has('live')) {
  const post = (i: number) => {
    const next = LATER[i % LATER.length]!;
    (next[0] === 'ines' ? b : a).add(signLater([next[0], i < LATER.length ? next[1] : `${next[1]} (${i})`]));
  };
  setTimeout(() => {
    post(0);
    post(1);
    let n = 2;
    setInterval(() => post(n++), 60000);
  }, 15000);
}
