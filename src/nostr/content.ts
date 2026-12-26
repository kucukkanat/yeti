import { parseEntity, type Entity } from './entities.ts';
import { cleanLine, safeUrl } from './profile.ts';
import type { NostrEvent } from './types.ts';
import { isHex64 } from './types.ts';

export type Token =
  | { type: 'text'; text: string }
  | { type: 'break' }
  | { type: 'link'; url: string; label: string; named?: boolean }
  | { type: 'mention'; pubkey: string }
  | { type: 'quote'; entity: Exclude<Entity, { type: 'profile' }> }
  | { type: 'topic'; tag: string; label: string }
  /** A picture used as a letter (NIP-30). */
  | { type: 'emoji'; name: string; url: string };

export interface Media {
  url: string;
  kind: 'image' | 'video';
  width?: number;
  height?: number;
  blurhash?: string;
  alt?: string;
  mime?: string;
}
export interface ParsedContent {
  /** Text with media links taken out and outer blank lines trimmed. */
  tokens: Token[];
  media: Media[];
  /** Topics listed at the start or end, as opposed to words in a sentence. Shown small, below the text. */
  topics: { tag: string; label: string }[];
  /** Set when the author asks for care before showing this (NIP-36): the reason, or ''. */
  warning?: string;
  /** Nothing but a few emoji, or nothing but one link. */
  solo?: 'emoji' | 'link';
  /** Written from right to left. */
  rtl?: boolean;
  /** Plain text for labels, previews and notifications. Mentions are left out. */
  text: string;
}

const IMAGE = /\.(jpe?g|png|gif|webp|avif|svg)$/i;
const VIDEO = /\.(mp4|webm|mov|m4v)$/i;
const SPLIT = /(https?:\/\/[^\s<>"]+|(?:nostr:)?(?:npub|nprofile|note|nevent|naddr)1[02-9ac-hj-np-z]{20,}|#[\p{L}\p{N}_]+|#\[\d{1,3}\]|:[\w-]{1,40}:)/giu;
/** Pictures written as Markdown: only the address counts. Named links keep their name. */
const MD_IMAGE = /!\[[^\]\n]{0,300}\]\((https?:\/\/[^\s()]{1,2000})\)/g;
const MD_LINK = /\[([^\]\n]{1,120})\]\((https?:\/\/[^\s()]{1,2000})\)/g;
/** Invoices, tokens, keys and encoded data: nobody reads them, and they push everything else off the screen. */
const BLOB = /[A-Za-z0-9+/=_-]{72,}/g;
const EMOJI_ONLY = /^(?:\p{Extended_Pictographic}|\p{Emoji_Component}|\s)+$/u;
const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;
const ADULT = /^(nsfw|porn|nude|nudes|xxx|sex|adult)$/i;
/** This many topics in a row are a list, not a sentence. */
const LIST = 3;

/** NIP-92 */
function imeta(e: Pick<NostrEvent, 'tags'>): Map<string, Omit<Media, 'kind'>> {
  const out = new Map<string, Omit<Media, 'kind'>>();
  for (const t of e.tags) {
    if (t[0] !== 'imeta') continue;
    const f = new Map(t.slice(1).map((x) => [x.slice(0, x.indexOf(' ')), x.slice(x.indexOf(' ') + 1)]));
    const url = safeUrl(f.get('url'));
    if (!url) continue;
    const dim = /^(\d{1,5})(?:\.\d+)?x(\d{1,5})(?:\.\d+)?$/.exec(f.get('dim') ?? '');
    const [w, h] = [Number(dim?.[1]), Number(dim?.[2])];
    const blurhash = f.get('blurhash');
    const alt = f.get('alt');
    const mime = f.get('m');
    out.set(url, {
      url,
      ...(w && h ? { width: w, height: h } : {}),
      ...(blurhash && blurhash.length < 120 ? { blurhash } : {}),
      ...(alt ? { alt: alt.slice(0, 1000) } : {}),
      ...(mime ? { mime } : {}),
    });
  }
  return out;
}

/** Trailing punctuation belongs to the sentence, not the link. Balanced closing brackets stay. */
function trimUrl(raw: string): string {
  // Counted once: strangers write these, and a note of nothing but brackets must not hold up the app.
  let spare = 0;
  for (const c of raw) spare += c === ')' ? 1 : c === '(' ? -1 : 0;
  let end = raw.length;
  for (; end; end--) {
    const last = raw[end - 1]!;
    if (last === ')' && spare > 0) spare--;
    else if (!/[.,;:!?'"»”’]/.test(last)) break;
  }
  return raw.slice(0, end);
}

function warningOf(e: Pick<NostrEvent, 'tags'>): string | undefined {
  const t = e.tags.find((x) => x[0] === 'content-warning');
  if (t) return cleanLine(t[1], 80);
  return e.tags.some((x) => x[0] === 't' && ADULT.test(x[1] ?? '')) ? 'Adult content' : undefined;
}

/** Takes the lists of topics at both ends out of the text. */
function splitTopics(tokens: Token[]): { tokens: Token[]; topics: ParsedContent['topics'] } {
  const gap = (t: Token) => t.type === 'break' || t.type === 'quote' || (t.type === 'text' && !t.text.replace(/[\s,;|/\u200b-\u200d\ufeff\u2060]/g, ''));
  const run = (list: Token[]) => {
    let n = 0;
    let end = 0;
    for (let i = 0; i < list.length && (list[i]!.type === 'topic' || gap(list[i]!)); i++) if (list[i]!.type === 'topic') [n, end] = [n + 1, i + 1];
    return n >= LIST ? end : 0;
  };
  const tail = run([...tokens].reverse());
  let rest = tail ? tokens.slice(0, tokens.length - tail) : tokens;
  const head = run(rest);
  rest = rest.slice(head);
  if (!tail && !head) return { tokens, topics: [] };
  const taken = [...tokens.slice(0, head), ...(tail ? tokens.slice(tokens.length - tail) : [])];
  const topics = new Map<string, string>();
  for (const t of taken) if (t.type === 'topic' && !topics.has(t.tag)) topics.set(t.tag, t.label);
  return { tokens: [...rest, ...taken.filter((t) => t.type === 'quote')], topics: [...topics].map(([tag, label]) => ({ tag, label })) };
}

const cache = new WeakMap<object, ParsedContent>();

export function parseContent(event: Pick<NostrEvent, 'content' | 'tags'>): ParsedContent {
  const hit = cache.get(event);
  if (hit) return hit;
  const meta = imeta(event);
  const media: Media[] = [];
  const tokens: Token[] = [];
  const addText = (text: string) => {
    if (!text) return;
    const lines = text.split('\n');
    lines.forEach((line, i) => {
      if (i) tokens.push({ type: 'break' });
      const last = tokens.at(-1);
      if (!line) return;
      if (last?.type === 'text') last.text += line;
      else tokens.push({ type: 'text', text: line });
    });
  };
  const names = new Map<string, string>();
  const emoji = new Map(event.tags.flatMap((t) => (t[0] === 'emoji' && t[1] && safeUrl(t[2]) ? [[t[1], safeUrl(t[2])!] as const] : [])));
  const src = event.content
    .slice(0, 40000)
    .replace(/\r\n?/g, '\n')
    // Direction overrides can make one word look like another. Text finds its own direction without them.
    .replace(/[\u202a-\u202e\u2066-\u2069]/g, '')
    // Stacked accents that climb over the lines above.
    .replace(/(\p{M}{4})\p{M}+/gu, '$1')
    // Signs of Markdown, which short notes do not use.
    .replace(/^#{1,6} +(?=\S)/gm, '')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(MD_IMAGE, ' $1 ')
    .replace(MD_LINK, (_m, name: string, url: string) => {
      // A name that looks like an address could promise another place than the one it leads to.
      if (!/\w\.\w/.test(name)) names.set(safeUrl(url) ?? '', cleanLine(name, 80));
      return `${url} `;
    });
  let at = 0;
  for (const m of src.matchAll(SPLIT)) {
    const start = m.index;
    if (start < at) continue;
    let raw = m[0];
    const before = src[start - 1];
    if (/^https?:/i.test(raw)) {
      raw = trimUrl(raw);
      const url = safeUrl(raw);
      if (!url) continue;
      addText(src.slice(at, start));
      at = start + raw.length;
      const info = meta.get(url);
      const path = new URL(url).pathname;
      const kind = info?.mime?.startsWith('video/') || VIDEO.test(path) ? 'video' : info?.mime?.startsWith('image/') || IMAGE.test(path) || info?.width || info?.blurhash ? 'image' : null;
      if (kind) {
        if (!media.some((x) => x.url === url)) media.push({ ...info, url, kind });
      } else {
        const u = new URL(url);
        const tail = (u.pathname === '/' ? '' : u.pathname) + u.search;
        tokens.push({ type: 'link', url, ...(names.get(url) ? { label: names.get(url)!, named: true } : { label: u.host.replace(/^www\./, '') + (tail.length > 24 ? `${tail.slice(0, 23)}…` : tail) }) });
      }
      continue;
    }
    if (raw.startsWith(':')) {
      const picture = emoji.get(raw.slice(1, -1));
      if (!picture) continue;
      addText(src.slice(at, start));
      at = start + raw.length;
      tokens.push({ type: 'emoji', name: raw, url: picture });
      continue;
    }
    // How people were mentioned in the early days: by the position of their tag.
    if (raw.startsWith('#[')) {
      const tag = event.tags[Number(raw.slice(2, -1))];
      if (!isHex64(tag?.[1]) || (tag[0] !== 'p' && tag[0] !== 'e')) continue;
      addText(src.slice(at, start));
      at = start + raw.length;
      tokens.push(tag[0] === 'p' ? { type: 'mention', pubkey: tag[1] } : { type: 'quote', entity: { type: 'event', id: tag[1], relays: tag[2] ? [tag[2]] : [] } });
      continue;
    }
    // Hashtags and bare ids only count at a word boundary.
    if (before && /[\p{L}\p{N}_/&]/u.test(before)) continue;
    if (raw.startsWith('#')) {
      if (/^#\d+$/.test(raw)) continue;
      addText(src.slice(at, start));
      at = start + raw.length;
      tokens.push({ type: 'topic', tag: raw.slice(1).toLowerCase(), label: raw });
      continue;
    }
    const entity = parseEntity(raw);
    if (!entity) continue;
    addText(src.slice(at, start));
    at = start + raw.length;
    if (entity.type === 'profile') tokens.push({ type: 'mention', pubkey: entity.pubkey });
    else tokens.push({ type: 'quote', entity });
  }
  addText(src.slice(at));
  // Picture and video events carry their media in tags only.
  if ([20, 21, 22].includes((event as Partial<NostrEvent>).kind ?? 1)) for (const m of meta.values()) if (!media.some((x) => x.url === m.url)) media.push({ ...m, kind: m.mime?.startsWith('video/') || VIDEO.test(new URL(m.url).pathname) ? 'video' : 'image' });
  for (const t of tokens) if (t.type === 'text' && t.text.length > 72) t.text = t.text.replace(BLOB, (b) => `${b.slice(0, 16)}…${b.slice(-6)}`);

  // Taking a media link out can leave empty lines or trailing spaces behind.
  const blank = (t: Token | undefined) => t?.type === 'break' || (t?.type === 'text' && !t.text.replace(/[\u200b-\u200d\ufeff\u2060]/g, '').trim());
  const split = splitTopics(tokens);
  tokens.splice(0, tokens.length, ...split.tokens);
  while (tokens.length && blank(tokens[0])) tokens.shift();
  // Quotes are drawn below the text, so empty lines in front of them at the end would only be a gap.
  for (let i = tokens.length - 1; i >= 0 && (blank(tokens[i]) || tokens[i]!.type === 'quote'); i--) if (blank(tokens[i])) tokens.splice(i, 1);
  const tidy: Token[] = [];
  let breaks = 0;
  for (const t of tokens) {
    breaks = t.type === 'break' ? breaks + 1 : 0;
    if (breaks <= 2) tidy.push(t);
  }
  const written = tidy.map((t) => (t.type === 'text' ? t.text : t.type === 'break' ? '\n' : t.type === 'emoji' ? t.name : t.type === 'link' || t.type === 'topic' ? t.label : '')).join('');
  const text = (written.trim() ? written : split.topics.map((t) => t.label).join(' '))
    .replace(/[ \t]+/g, ' ')
    .trim();
  const warning = warningOf(event);
  const inline = tidy.filter((t) => t.type !== 'quote');
  const solo = inline.length === 1 && inline[0]!.type === 'link' ? 'link' : inline.length && text.length <= 24 && inline.every((t) => t.type === 'emoji' || (t.type === 'text' && EMOJI_ONLY.test(t.text) && !/\d/.test(t.text))) ? 'emoji' : undefined;
  // The first letter that has a direction decides.
  const letter = /\p{L}/u.exec(inline.flatMap((t) => (t.type === 'text' ? [t.text] : [])).join(' '))?.[0];
  const out: ParsedContent = {
    tokens: tidy,
    topics: split.topics,
    media,
    text,
    ...(warning === undefined ? {} : { warning }),
    ...(solo ? { solo } : {}),
    ...(letter && RTL.test(letter) ? { rtl: true } : {}),
  };
  cache.set(event, out);
  return out;
}

/**
 * Written by a program for a program, or nothing at all. Such notes do exist by the thousand; in a feed they
 * are only noise.
 */
export function isNoise(e: Pick<NostrEvent, 'content' | 'tags' | 'kind'>): boolean {
  if (e.kind !== 1) return false;
  const c = e.content.trim();
  if (!c) return !e.tags.some((t) => t[0] === 'imeta' || t[0] === 'q');
  if (!/^[{[]/.test(c) || !/[}\]]$/.test(c)) return false;
  try {
    const v: unknown = JSON.parse(c);
    return typeof v === 'object' && v !== null;
  } catch {
    return false;
  }
}
