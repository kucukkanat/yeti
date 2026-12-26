import { nowSeconds } from '../lib/time.ts';
import type { NostrClient } from './client.ts';
import { cleanLine, parseProfile } from './profile.ts';
import type { NostrEvent } from './types.ts';
import { isHex64, Kind, tagValue, tagValues } from './types.ts';

/** A follow pack (kind 39089): a named group of people that anyone can publish. */
export interface Pack {
  id: string;
  author: string;
  identifier: string;
  title: string;
  about: string;
  image: boolean;
  people: string[];
  at: number;
}
export function readPack(e: NostrEvent): Pack {
  return {
    id: e.id,
    author: e.pubkey,
    identifier: tagValue(e, 'd') ?? '',
    title: cleanLine(tagValue(e, 'title') ?? tagValue(e, 'name'), 60),
    about: cleanLine(tagValue(e, 'description'), 200),
    image: !!tagValue(e, 'image'),
    people: [...new Set(tagValues(e, 'p').filter(isHex64))],
    at: e.created_at,
  };
}

const DAY = 86400;
/** Not for a first impression: adult, block lists, bots, and what other apps' tests left behind. */
const NEVER = /\b(nsfw|porn\w*|xxx+|18\+|onlyfans|scam\w*|spam\w*|block ?list|mute ?list|bots?|(mine|preview|timeline|editable|functional|toggle) pack|tests?\d*|untitled)\b/i;
/** Left over from a program: long numbers, or a word that is a random id. */
const MACHINE = /\d{6,}|\b(?=\w*\d\w*\d\w*\d)(?=\w*[a-z]\w*[a-z])[a-z0-9]{9,}\b/i;
/** Titles that only make sense to the one who made the list. */
const PRIVATE = /\b(fav(ou?rites?|s)?|my|flws|follows?|friends|frens|recs|starter|recommended|awesome|cool)\b/i;
/** One group per subject, and what a newcomer is most likely to enjoy first. */
const SUBJECTS: [name: string, words: RegExp, appeal: number][] = [
  ['money', /\b(bitcoin\w*|btc|xbt|xmr|monero|crypto\w*|sats|stackers?\w*|lightning|zaps?|economy)\b/i, -1],
  ['photo', /\bphoto\w*/i, 4],
  ['music', /\b(music\w*|songs?|bands?|dj|radio|podcast\w*)\b/i, 4],
  ['news', /\b(news\w*|not[ií]cias?|nachrichten|journalis\w*|reporters?|media)\b/i, 3],
  ['art', /\b(art|arts|artists?|artworks?|creatives?|creators?|draw\w*|illustrat\w*|design\w*|craft\w*)\b/i, 4],
  ['words', /\b(books?|writ\w+|authors?|poe(ts?|try)|read\w*|literature)\b/i, 3],
  ['nature', /\b(nature|animals?|birds?|cats?|dogs?|farm\w*|garden\w*|grow\w*|homestead\w*|outdoors?|hiking)\b/i, 3],
  ['food', /\b(food\w*|cook\w*|chefs?|bread|baking|coffee|wine|beer)\b/i, 3],
  ['science', /\b(scien\w+|space|astronom\w*|physics|math\w*|history|education)\b/i, 3],
  ['play', /\b(games?|gam(ing|ers?)|chess|memes?|humou?r|comedy|funny|film\w*|movies?|cinema|tv|anime|manga)\b/i, 3],
  ['sport', /\b(sports?|football|soccer|running|runners?|cycl\w+|climb\w*|fitness)\b/i, 3],
  ['travel', /\b(travel\w*|cities|places)\b/i, 3],
  ['nostr', /\b(nostr\w*|relays?|clients?|protocol|nip-?\w+|npubs?|devs?|developers?|soapbox|amethyst|apps?)\b/i, -1],
];
const subjectOf = (p: Pack) => SUBJECTS.find(([, words]) => words.test(p.title)) ?? SUBJECTS.find(([, words]) => words.test(p.about));

/** Words that give away a language, for people whose device is set to another one. */
const TONGUES: Record<string, RegExp> = {
  de: /[äöüß]|\b(und|der|die|das|deutsch\w*|liste|für|sammlung)\b/i,
  fr: /[çœèê]|\b(les|des|du|français\w*|nostrfr|médias\w*)\b/i,
  es: /[ñ¿¡]|\b(los|las|el|del|español\w*|negocios|noticias|y)\b/i,
  pt: /[ãõ]|\b(do|da|dos|das|brasil\w*|notícias|comunidade|português\w*|contas)\b/i,
};
const SCRIPTS: [RegExp, RegExp][] = [
  [/[\u0400-\u04ff]/, /^(ru|uk|bg|sr|be|mk|kk)/],
  [/[\u3040-\u30ff]/, /^ja/],
  [/[\u4e00-\u9fff]/, /^(zh|ja)/],
  [/[\uac00-\ud7af]/, /^ko/],
  [/[\u0600-\u06ff]/, /^(ar|fa|ur)/],
  [/[\u0590-\u05ff]/, /^(he|yi)/],
  [/[\u0e00-\u0e7f]/, /^th/],
];
/** -1 for a language the reader has not set up, 1 for one they have besides English, 0 when it cannot be told. */
function tongue(p: Pack, languages: readonly string[]): -1 | 0 | 1 {
  const words = `${p.title} ${p.about}`;
  const marks: [RegExp, RegExp][] = [...SCRIPTS, ...Object.entries(TONGUES).map(([l, r]): [RegExp, RegExp] => [r, new RegExp(`^${l}`)])];
  const hits = marks.filter(([letters]) => letters.test(words));
  if (!hits.length) return 0;
  return hits.some(([, lang]) => languages.some((l) => lang.test(l))) ? 1 : -1;
}

export interface PackTaste {
  isMuted?: (pubkey: string) => boolean;
  /** Extra points, for example for packs by people one follows. */
  bonus?: (p: Pack) => number;
  /** How many from one author, and how many on one subject. */
  perAuthor?: number;
  perSubject?: number;
  languages?: readonly string[];
  limit?: number;
}
const ownLanguages = () => (typeof navigator === 'undefined' ? ['en'] : (navigator.languages ?? ['en'])).map((l) => l.toLowerCase());

/**
 * Anyone can publish a pack, so first impressions need care. Junk is dropped; the rest is ranked by how current,
 * well described and generally interesting it is. Weak ones only fill up when there is little else.
 */
export function rankPacks(events: NostrEvent[], { isMuted = () => false, bonus = () => 0, perAuthor = 1, perSubject = 1, languages = ownLanguages(), limit = 12 }: PackTaste = {}): Pack[] {
  const now = nowSeconds();
  const list = events.flatMap((e) => {
    if (isMuted(e.pubkey)) return [];
    const pack = readPack(e);
    const people = pack.people.filter((p) => !isMuted(p));
    const n = people.length;
    if (pack.title.length < 3 || n < 3 || n > 150 || NEVER.test(`${pack.title} ${pack.about}`) || MACHINE.test(pack.title)) return [];
    const age = (now - pack.at) / DAY;
    const subject = subjectOf(pack);
    const right = n >= 8 && n <= 60;
    const lang = tongue(pack, languages);
    const odd = lang < 0;
    const extra = bonus(pack);
    const score =
      (right ? 3 : n > 60 ? 0 : 1) +
      (pack.about ? 2 : 0) +
      (pack.image ? 1 : 0) +
      (age < 45 ? 2 : age < 120 ? 1 : age > 300 ? -2 : 0) +
      (subject?.[2] ?? 0) -
      (PRIVATE.test(pack.title) ? 2 : 0) -
      (odd ? 6 : 0) +
      (lang > 0 ? 4 : 0) +
      extra;
    return [{ pack: { ...pack, people }, score, subject: subject?.[0], good: extra > 0 || (right && !odd && (!!pack.about || pack.image || (subject?.[2] ?? 0) > 0)) }];
  });
  list.sort((a, b) => b.score - a.score || b.pack.at - a.pack.at || (a.pack.id < b.pack.id ? -1 : 1));
  const authors = new Map<string, number>();
  const subjects = new Map<string, number>();
  const chosen: typeof list = [];
  const titles = new Set<string>();
  const wanted = list.filter((x) => x.good).length >= 5 ? list.filter((x) => x.good) : list;
  for (const x of wanted) {
    if (chosen.length >= limit) break;
    const title = x.pack.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const [a, s] = [authors.get(x.pack.author) ?? 0, x.subject ? (subjects.get(x.subject) ?? 0) : 0];
    if (a >= perAuthor || s >= perSubject || titles.has(title)) continue;
    // Mostly the same people under another name.
    const mine = new Set(x.pack.people);
    if (chosen.some(({ pack }) => pack.people.filter((p) => mine.has(p)).length > 0.6 * Math.min(pack.people.length, mine.size) && mine.size > 5)) continue;
    titles.add(title);
    authors.set(x.pack.author, a + 1);
    if (x.subject) subjects.set(x.subject, s + 1);
    chosen.push(x);
  }
  return chosen.map((x) => x.pack);
}

const asked = new WeakMap<NostrClient, { at: number; run: Promise<void> }>();
/** Brings recent packs into the store. They are large, so one relay is enough unless it has few or is slow. */
export function loadPacks(client: NostrClient): Promise<void> {
  const old = asked.get(client);
  if (old && Date.now() - old.at < 20 * 60000) return old.run;
  const filter = { kinds: [Kind.FollowPack], limit: 100 };
  const run = (async () => {
    await client.loadCached(filter);
    const relays = [...client.router.defaults].sort((a, b) => client.pool.health(b) - client.pool.health(a));
    const have = () => client.store.query(filter).length;
    // The next one is only asked when the one before is slow to answer or has few.
    const before = have();
    for (const url of relays) {
      let over = false;
      const job = client.fetch([filter], { relays: [url] }).then(() => (over = true));
      await Promise.race([job, pause(700)]);
      if (have() > before) await Promise.race([job, pause(2500)]);
      if (over && have() >= 40) break;
    }
    // Nobody there: the next visit asks again.
    if (!client.store.query(filter).length) asked.delete(client);
  })();
  asked.set(client, { at: Date.now(), run });
  return run;
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const LATELY = 21 * DAY;
/**
 * Looks behind the titles: are these real accounts that still write? Keeps the order, drops the rest, and puts
 * people with a face who wrote lately first. Their notes are in memory afterwards, which is a head start for the feed.
 */
export async function vetPacks(client: NostrClient, packs: Pack[]): Promise<Pack[]> {
  const since = nowSeconds() - LATELY;
  const sample = (p: Pack) => p.people.slice(0, 40);
  const faces = [...new Set(packs.flatMap((p) => p.people.slice(0, 14)))];
  const relays = [...client.router.defaults].sort((a, b) => client.pool.health(b) - client.pool.health(a)).slice(0, 2);
  const jobs: Promise<unknown>[] = [Promise.race([client.people(faces), pause(1800)])];
  // A few at a time: relays limit how much one question may ask.
  for (let i = 0; i < packs.length; i += 4)
    jobs.push(client.fetch(packs.slice(i, i + 4).map((p) => ({ kinds: [Kind.Note], authors: sample(p), since, limit: 20 })), { relays: relays.slice(0, 1) }).then(async (r) => {
      if (!r.answered.length && relays[1]) await client.fetch(packs.slice(i, i + 4).map((p) => ({ kinds: [Kind.Note], authors: sample(p), since, limit: 20 })), { relays: [relays[1]] });
    }));
  await Promise.all(jobs);
  const profile = (p: string) => parseProfile(p, client.store.replaceable(Kind.Profile, p));
  return packs.flatMap((pack) => {
    const active = new Set(client.store.query({ kinds: [Kind.Note], authors: sample(pack), since }).map((e) => e.pubkey));
    const seen = pack.people.slice(0, 14);
    const named = seen.filter((p) => profile(p).named).length;
    if (active.size < Math.min(3, pack.people.length / 2) || named < seen.length / 2) return [];
    const rank = (p: string) => (profile(p).picture ? 2 : 0) + (active.has(p) ? 1 : 0);
    return [{ ...pack, people: [...pack.people].sort((a, b) => rank(b) - rank(a)) }];
  });
}
