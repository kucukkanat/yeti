import type { Profile } from '@/nostr';

/** People named in a draft: the text shows "@June Park", the note gets their id. */
export type Named = Record<string, string>;

/** The unfinished "@…" right before the caret, or null. Names may hold one space. */
export function mentionAt(text: string, caret: number): { start: number; query: string } | null {
  const m = /(^|[\s(])@([^\s@]{0,30}(?: [^\s@]{0,30})?)$/u.exec(text.slice(0, caret));
  if (!m) return null;
  return { start: caret - m[2]!.length - 1, query: m[2]! };
}

const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** People whose name or address starts with the query, closest first. `people` is in order of preference. */
export function findPeople(people: Profile[], query: string, max = 8): Profile[] {
  const q = plain(query);
  if (!q) return people.filter((p) => p.named).slice(0, max);
  const score = (p: Profile) => {
    const name = plain(p.name);
    if (name.startsWith(q)) return 0;
    if (name.split(/\s+/).some((w) => w.startsWith(q))) return 1;
    if (p.address && plain(p.address).startsWith(q)) return 2;
    return -1;
  };
  return people
    .map((p, i) => ({ p, i, s: p.named ? score(p) : -1 }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => a.s - b.s || a.i - b.i)
    .slice(0, max)
    .map((x) => x.p);
}

export function insertMention(text: string, at: { start: number; query: string }, name: string): { text: string; caret: number } {
  const end = at.start + 1 + at.query.length;
  const put = `@${name} `;
  // Do not leave two spaces when one is already there.
  const rest = text.slice(end).replace(/^ /, '');
  return { text: text.slice(0, at.start) + put + rest, caret: at.start + put.length };
}

/** Turns names back into ids for the published note. Also completes ids that were pasted bare. */
export function encodeMentions(text: string, named: Named, encode: (pubkey: string) => string): string {
  const names = Object.keys(named).sort((a, b) => b.length - a.length);
  let out = '';
  for (let i = 0; i < text.length; ) {
    const name = text[i] === '@' && (i === 0 || /[\s(]/.test(text[i - 1]!)) ? names.find((n) => text.startsWith(n, i + 1) && !/[\p{L}\p{N}]/u.test(text[i + 1 + n.length] ?? '')) : undefined;
    if (name) {
      out += `nostr:${encode(named[name]!)}`;
      i += name.length + 1;
    } else out += text[i++];
  }
  return out.replace(/(^|[\s(])((?:npub|nprofile|note|nevent|naddr)1[02-9ac-hj-np-z]{20,})/g, '$1nostr:$2');
}

/** Pieces of the draft for the highlight behind the text. */
export function markMentions(text: string, named: Named): { text: string; mark: boolean }[] {
  const out: { text: string; mark: boolean }[] = [];
  const names = Object.keys(named).sort((a, b) => b.length - a.length);
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '@') continue;
    const n = names.find((x) => text.startsWith(x, i + 1));
    if (!n) continue;
    if (i > from) out.push({ text: text.slice(from, i), mark: false });
    out.push({ text: `@${n}`, mark: true });
    from = i + n.length + 1;
    i = from - 1;
  }
  if (from < text.length) out.push({ text: text.slice(from), mark: false });
  return out;
}
