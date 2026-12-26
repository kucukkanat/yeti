import { parseEntity, type Entity } from './entities.ts';
import { safeUrl } from './profile.ts';
import type { NostrEvent } from './types.ts';

export type Token =
  | { type: 'text'; text: string }
  | { type: 'break' }
  | { type: 'link'; url: string; label: string }
  | { type: 'mention'; pubkey: string }
  | { type: 'quote'; entity: Exclude<Entity, { type: 'profile' }> }
  | { type: 'topic'; tag: string; label: string };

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
  /** Plain text for labels, previews and notifications. Mentions are left out. */
  text: string;
}

const IMAGE = /\.(jpe?g|png|gif|webp|avif|svg)$/i;
const VIDEO = /\.(mp4|webm|mov|m4v)$/i;
const SPLIT = /(https?:\/\/[^\s<>"]+|(?:nostr:)?(?:npub|nprofile|note|nevent|naddr)1[02-9ac-hj-np-z]{20,}|#[\p{L}\p{N}_]+)/giu;

/** NIP-92 */
function imeta(e: Pick<NostrEvent, 'tags'>): Map<string, Omit<Media, 'kind'>> {
  const out = new Map<string, Omit<Media, 'kind'>>();
  for (const t of e.tags) {
    if (t[0] !== 'imeta') continue;
    const f = new Map(t.slice(1).map((x) => [x.slice(0, x.indexOf(' ')), x.slice(x.indexOf(' ') + 1)]));
    const url = safeUrl(f.get('url'));
    if (!url) continue;
    const dim = /^(\d{1,5})x(\d{1,5})$/.exec(f.get('dim') ?? '');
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
  let u = raw;
  for (;;) {
    const last = u.at(-1) ?? '';
    if (/[.,;:!?'"»”’]/.test(last)) u = u.slice(0, -1);
    else if (last === ')' && u.split('(').length < u.split(')').length) u = u.slice(0, -1);
    else return u;
  }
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
  const src = event.content.slice(0, 40000).replace(/\r\n?/g, '\n');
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
      const kind = info?.mime?.startsWith('video/') || VIDEO.test(path) ? 'video' : info?.mime?.startsWith('image/') || IMAGE.test(path) ? 'image' : null;
      if (kind) {
        if (!media.some((x) => x.url === url)) media.push({ ...info, url, kind });
      } else {
        const u = new URL(url);
        const tail = (u.pathname === '/' ? '' : u.pathname) + u.search;
        tokens.push({ type: 'link', url, label: u.host.replace(/^www\./, '') + (tail.length > 24 ? `${tail.slice(0, 23)}…` : tail) });
      }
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

  // Taking a media link out can leave empty lines or trailing spaces behind.
  const blank = (t: Token | undefined) => t?.type === 'break' || (t?.type === 'text' && !t.text.replace(/[\u200b-\u200d\ufeff\u2060]/g, '').trim());
  while (tokens.length && blank(tokens[0])) tokens.shift();
  // Quotes are drawn below the text, so empty lines in front of them at the end would only be a gap.
  for (let i = tokens.length - 1; i >= 0 && (blank(tokens[i]) || tokens[i]!.type === 'quote'); i--) if (blank(tokens[i])) tokens.splice(i, 1);
  const tidy: Token[] = [];
  let breaks = 0;
  for (const t of tokens) {
    breaks = t.type === 'break' ? breaks + 1 : 0;
    if (breaks <= 2) tidy.push(t);
  }
  const text = tidy
    .map((t) => (t.type === 'text' ? t.text : t.type === 'break' ? '\n' : t.type === 'link' || t.type === 'topic' ? t.label : ''))
    .join('')
    .replace(/[ \t]+/g, ' ')
    .trim();
  const out = { tokens: tidy, media, text };
  cache.set(event, out);
  return out;
}
