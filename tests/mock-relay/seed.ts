import { createHash } from 'node:crypto';
import { npubEncode, nsecEncode } from 'nostr-tools/nip19';
import { wrapEvent } from 'nostr-tools/nip59';
import { finalizeEvent, getPublicKey, type NostrEvent } from 'nostr-tools/pure';

/**
 * A small believable world. Keys are derived from the names, so they are the same on every run.
 * They are public by design: never use them anywhere but the mock relay.
 */
export interface Person {
  id: string;
  sk: Uint8Array;
  pubkey: string;
  name: string;
  about: string;
}
const person = (id: string, name: string, about: string): Person => {
  const sk = new Uint8Array(createHash('sha256').update(`sample person: ${id}`).digest());
  return { id, sk, pubkey: getPublicKey(sk), name, about };
};

export const PEOPLE = {
  sam: person('sam', 'Sam Rivera', 'New here. Interested in food, bikes and small software.'),
  mara: person('mara', 'Mara Lindqvist', 'Grows vegetables on a hill'),
  tobi: person('tobi', 'Tobi Adeyemi', 'Runs a small relay from a cupboard'),
  june: person('june', 'June Park', 'Illustrator, slow cyclist'),
  rafa: person('rafa', 'Rafael Costa', 'Bakes at four, surfs at ten'),
  ines: person('ines', 'Ines Novak', 'Night bus driver and film photographer'),
  otto: person('otto', 'Otto Brandt', 'Repairs radios older than himself'),
  noor: person('noor', 'Noor Haddad', 'Beekeeper. The bees are mostly in charge.'),
  pim: person('pim', 'Pim de Wit', 'Ferry crew, amateur weather person'),
  lena: person('lena', 'Lena Fischer', 'Teaches chemistry, collects pencils'),
} satisfies Record<string, Person>;
export type PersonId = keyof typeof PEOPLE;

export const ADDRESS: Record<string, string> = {
  sam: 'sam@home.example', mara: 'mara@fjordmail.example', tobi: 'tobi@relayhaus.example', june: 'june@papercrane.example',
  rafa: 'rafael@maresia.example', ines: 'ines@nightbus.example', otto: 'otto@werkbank.example', noor: 'noor@hives.example', pim: 'pim@veerpont.example',
};

export interface World {
  /** Where each event lives: relay A is everybody's default, relay B is where Ines, Otto and Noor write. */
  a: NostrEvent[];
  b: NostrEvent[];
  /** Notes by a short name, for tests. */
  notes: Record<string, NostrEvent>;
}

export function buildWorld({ a, b, media, now = Math.floor(Date.now() / 1000) }: { a: string; b: string; media: string; now?: number }): World {
  const world: World = { a: [], b: [], notes: {} };
  const onB = new Set<PersonId>(['ines', 'otto', 'noor']);
  const pk = (id: PersonId) => PEOPLE[id].pubkey;
  const sign = (by: PersonId, kind: number, ago: number, content: string, tags: string[][] = []) =>
    finalizeEvent({ kind, created_at: now - ago, content, tags }, PEOPLE[by].sk);
  const put = (by: PersonId, e: NostrEvent) => {
    (onB.has(by) ? world.b : world.a).push(e);
    return e;
  };
  const both = (e: NostrEvent) => {
    world.a.push(e);
    world.b.push(e);
  };
  const m = 60;
  const h = 3600;
  const day = 86400;

  const ids = Object.keys(PEOPLE) as PersonId[];
  for (const id of ids) {
    const p = PEOPLE[id];
    // Profiles and lists are on relay A, which also plays the indexer.
    world.a.push(sign(id, 0, 90 * day, JSON.stringify({ name: id, display_name: p.name, about: p.about, ...(ADDRESS[id] ? { nip05: ADDRESS[id] } : {}) })));
    const home = onB.has(id) ? b : a;
    world.a.push(sign(id, 10002, 80 * day, '', [['r', home]]));
    world.a.push(sign(id, 10050, 80 * day, '', [['relay', a]]));
  }
  const follows: Partial<Record<PersonId, PersonId[]>> = {
    sam: ['mara', 'tobi', 'june', 'rafa', 'ines', 'otto'],
    mara: ['sam', 'otto', 'june', 'noor'],
    june: ['sam', 'mara', 'rafa', 'lena'],
    ines: ['sam', 'june', 'pim'],
    tobi: ['rafa', 'otto', 'lena'],
    otto: ['mara', 'tobi', 'ines'],
  };
  for (const [id, list] of Object.entries(follows)) world.a.push(sign(id as PersonId, 3, 30 * day, '', list.map((x) => ['p', pk(x)])));

  const note = (key: string, by: PersonId, ago: number, text: string, tags: string[][] = []) => {
    world.notes[key] = put(by, sign(by, 1, ago, text, tags));
  };
  const picture = (file: string, dim: string, alt: string, blurhash: string) => {
    const url = `${media}/media/${file}`;
    return { url, tag: ['imeta', `url ${url}`, 'm image/svg+xml', `dim ${dim}`, `alt ${alt}`, `blurhash ${blurhash}`] };
  };
  const shed = picture('allotment.svg', '1440x1000', 'Snow-covered allotment at dusk with a small shed, its door hanging loose', 'LKLEg8Mx-p%h00ozRiM{*0x]M{RO');
  const mug = picture('mug.svg', '900x1140', 'Ink drawing of a blue mug on a table, light from the left', 'LZOf*~xa~Txt~qj[NIfk^yWB9IWC');
  const loaf = picture('loaf.svg', '1200x780', 'A dark loaf with three cuts in the crust', 'LDEd*Bs.0ij[0*azs.az0PWW};jt');

  note('starter', 'rafa', 6 * m, 'Sourdough update: the starter survived a week in the fridge without me. I did not survive a week without it.');
  note('snow', 'mara', 18 * m, `First proper snow on the allotment. The leeks are fine. The shed door is not.\n${shed.url}`, [shed.tag]);
  note('mug', 'june', 34 * m, 'If you are learning to draw, draw the same mug every day for a month. By week three you stop drawing a mug and start drawing the light.');
  note('cat', 'tobi', 61 * m, 'The relay had 11 minutes of downtime last night. Cause: my cat has learned what a power strip is.');
  note('bus', 'ines', 2 * h, '4:40 am, last stop, one passenger. She said thank you to the bus as well as to me.');
  note('receiver', 'otto', 3 * h, 'Opened a 1958 receiver today and found a note from the last person who repaired it. He apologised for the solder.');
  note('lisbon', 'june', 5 * h, 'Which bakery in Lisbon should I plan an entire trip around? Serious answers only. #bread #lisbon', [['t', 'bread'], ['t', 'lisbon']]);
  note('knob', 'otto', 7 * h, 'Looking for a brown bakelite knob, 6 mm shaft, slightly too small to be useful to anyone else. #radio', [['t', 'radio']]);
  note('loaf', 'rafa', 9 * h, `Four in the morning, first loaf out. #bread\n${loaf.url}`, [loaf.tag, ['t', 'bread']]);
  note('film', 'ines', 12 * h, 'Found an undeveloped roll in a coat I have not worn since 2019. #film', [['t', 'film']]);
  note('quote', 'mara', 14 * h, `This is the correct way to run a relay. nostr:${npubEncode(pk('tobi'))} should put it on the wall.`, [['p', pk('tobi')]]);
  note('bees', 'noor', 15 * h, 'Checked the hives. Forty thousand of them, one of me, and somehow I am the one being inspected.');
  note('ferry', 'pim', 16 * h, 'Fog so thick this morning that the ferry apologised to a buoy.');
  note('pencil', 'lena', 20 * h, 'A student asked if atoms get tired. Best question of the term.');
  note('sam1', 'sam', 26 * h, 'Every radio deserves a second owner.');
  note('mug2', 'june', 28 * h, `Day 19 of the mug.\n${mug.url}`, [mug.tag]);
  note('link', 'tobi', 30 * h, 'Wrote down how the cupboard relay works, cables and all: https://relayhaus.example/notes/cupboard-relay-2nd-edition');
  const filler: [PersonId, string][] = [
    ['mara', 'Rule one of the allotment: whatever you planted, the slugs planted it too.'],
    ['rafa', 'Water was cold. Bread was warm. Good morning.'],
    ['otto', 'It hums. It is not supposed to hum. But it is a nice hum.'],
    ['tobi', 'Uptime is a feeling.'],
    ['ines', 'A man got on with a door. Just a door. He paid for one ticket.'],
    ['june', 'Cycled so slowly today that a duck overtook me. On foot.'],
  ];
  for (let i = 0; i < 60; i++) {
    const [by, text] = filler[i % filler.length]!;
    note(`old${i}`, by, 2 * day + i * 5 * h, i < 6 ? text : `${text} (${Math.floor(i / 6) + 1})`);
  }

  const reply = (key: string, by: PersonId, ago: number, to: string, text: string) => {
    const parent = world.notes[to]!;
    const root = parent.tags.find((t) => t[0] === 'e' && t[3] === 'root');
    const tags = root
      ? [root, ['e', parent.id, a, 'reply', parent.pubkey]]
      : [['e', parent.id, a, 'root', parent.pubkey]];
    const people = new Set([parent.pubkey, ...parent.tags.filter((t) => t[0] === 'p').map((t) => t[1]!)]);
    const e = sign(by, 1, ago, text, [...tags, ...[...people].map((p) => ['p', p])]);
    world.notes[key] = e;
    both(e);
  };
  reply('r1', 'june', 4 * m, 'starter', 'Does it have a name yet?');
  reply('r2', 'rafa', 3 * m, 'r1', 'Doughlores. I was outvoted.');
  reply('r3', 'otto', 15 * m, 'snow', 'Hinge or frame? If it is the hinge I have a box of old ones.');
  reply('r4', 'mara', 12 * m, 'r3', 'Hinge! The top one sheared clean off.');
  reply('r5', 'otto', 9 * m, 'r4', 'Send me a photo with a coin next to it.');
  reply('r6', 'ines', 7 * m, 'snow', 'That light. What time was this?');
  reply('r7', 'mara', 30 * m, 'mug', 'Trying this with a leek.');
  reply('r8', 'tobi', 21 * m, 'mug', 'Day one. It looks like a bucket. I am at peace with this.');
  reply('r9', 'sam', 52 * m, 'cat', 'Promote the cat to operations.');
  reply('r10', 'june', 1 * h, 'bus', 'I would like to draw this, if that is all right with you.');
  reply('r11', 'ines', 55 * m, 'r10', 'Please do.');
  reply('r12', 'tobi', 2 * h, 'receiver', 'Did you leave a note for the next one?');
  reply('r13', 'otto', 110 * m, 'r12', 'Of course. I also apologised for the solder.');
  reply('r14', 'rafa', 4 * h, 'lisbon', 'Mine. This is a serious answer.');
  reply('r15', 'sam', 3 * h, 'lisbon', 'Any of them, if you go at eight.');
  reply('r16', 'june', 3 * m, 'r15', 'Start with the custard tarts and work outwards.');

  const like = (by: PersonId, ago: number, to: string) => {
    const t = world.notes[to]!;
    both(sign(by, 7, ago, '+', [['e', t.id, a, t.pubkey], ['p', t.pubkey], ['k', '1']]));
  };
  const likes: Record<string, PersonId[]> = {
    starter: ['june', 'mara', 'tobi'], snow: ['otto', 'ines', 'june', 'rafa', 'noor'], mug: ['sam', 'mara', 'tobi', 'rafa', 'ines', 'lena', 'pim'],
    cat: ['otto', 'lena', 'june'], bus: ['june', 'mara', 'pim', 'otto', 'tobi', 'lena'], receiver: ['tobi', 'mara', 'ines', 'noor'], lisbon: ['rafa'],
    r2: ['june', 'mara'], r9: ['tobi', 'june', 'otto'], sam1: ['otto', 'mara'],
  };
  for (const [key, people] of Object.entries(likes)) people.forEach((p, i) => like(p, 60 + i * 97, key));

  const repost = (by: PersonId, ago: number, to: string) => {
    const t = world.notes[to]!;
    put(by, sign(by, 6, ago, JSON.stringify(t), [['e', t.id, a, t.pubkey], ['p', t.pubkey]]));
  };
  repost('otto', 5 * h, 'sam1');
  repost('tobi', 8 * h, 'pencil');
  repost('ines', 13 * h, 'ferry');
  world.a.push(sign('mara', 1, 2 * h, `nostr:${npubEncode(pk('sam'))} is bringing gloves on Saturday.`, [['p', pk('sam')]]));

  const pack = (by: PersonId, id: string, title: string, about: string, people: PersonId[]) =>
    world.a.push(sign(by, 39089, 10 * day, '', [['d', id], ['title', title], ['description', about], ...people.map((p) => ['p', pk(p)])]));
  pack('mara', 'makers', 'Makers and menders', 'People who fix things, or at least open them', ['otto', 'june', 'mara', 'tobi', 'noor']);
  pack('rafa', 'early', 'Early risers', 'Awake before the birds and quite calm about it', ['rafa', 'ines', 'pim', 'noor']);
  pack('june', 'drawing', 'Draws every day', 'Sketchbooks, mugs, light', ['june', 'lena', 'ines']);

  const dm = (from: PersonId, to: PersonId, ago: number, content: string) => {
    const message = { kind: 14, created_at: now - ago, content, tags: [['p', pk(to)]] };
    for (const r of [from, to]) world.a.push(wrapEvent(message, PEOPLE[from].sk, pk(r)));
  };
  dm('mara', 'sam', 40 * m, 'Are you coming on Saturday? We are fixing the shed.');
  dm('sam', 'mara', 25 * m, 'Yes. Should I bring tools?');
  dm('mara', 'sam', 9 * m, 'Bring gloves and something warm to drink.');
  dm('sam', 'june', 3 * h, 'The mug drawings are great.');
  dm('june', 'sam', 2 * h, 'Day 19! Sending you the worst one.');
  dm('otto', 'sam', 3 * day + h, 'Found the part. It fits.');
  dm('sam', 'otto', 3 * day, 'You are a wizard.');
  return world;
}

/** Notes to publish while the app is open, for the "2 new" pill. */
export const LATER: [PersonId, string][] = [
  ['tobi', 'The power strip now lives in a locked box. The cat is sitting on the box.'],
  ['ines', 'Developing two rolls tonight. If they are blank I am blaming the cold.'],
];
export const signLater = ([by, content]: [PersonId, string]): NostrEvent =>
  finalizeEvent({ kind: 1, created_at: Math.floor(Date.now() / 1000), content, tags: [] }, PEOPLE[by].sk);

export const credentials = () => Object.values(PEOPLE).map((p) => ({ id: p.id, name: p.name, npub: npubEncode(p.pubkey), nsec: nsecEncode(p.sk) }));
