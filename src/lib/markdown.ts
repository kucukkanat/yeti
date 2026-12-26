/** The part of Markdown that articles use. It produces data, never markup, and takes time in proportion to the length whatever a stranger writes. */
export type Inline =
  | { type: 'text'; text: string }
  | { type: 'strong' | 'em' | 'del'; children: Inline[] }
  | { type: 'code'; text: string }
  | { type: 'link'; url: string; children: Inline[] }
  | { type: 'image'; url: string; alt: string }
  /** A nostr: address, for whoever draws this to look up. */
  | { type: 'entity'; uri: string }
  | { type: 'break' };
export type Block =
  | { type: 'heading'; level: number; children: Inline[] }
  | { type: 'paragraph'; children: Inline[] }
  | { type: 'code'; text: string }
  | { type: 'quote'; blocks: Block[] }
  | { type: 'list'; ordered: boolean; start: number; items: Block[][] }
  | { type: 'rule' };

const MOST = 300000;
const DEEPEST = 6;
const MARKS = { '**': 'strong', __: 'strong', '*': 'em', _: 'em', '~~': 'del' } as const;
const NEXT = /\\[!-/:-@[-`{-~]|`+|!?\[|\*\*|__|~~|[*_]|https?:\/\/[^\s<>"]+|(?:nostr:)?(?:npub|nprofile|note|nevent|naddr)1[02-9ac-hj-np-z]{20,}|\n/gi;
const WORD = /[\p{L}\p{N}]/u;

const web = (raw: string) => {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : undefined;
  } catch {
    return undefined;
  }
};

/** `[label](address "title")` from the bracket on. Both parts have a longest length, so a page of brackets is not a problem. */
function bracket(s: string, at: number): { label: string; url: string; end: number } | null {
  const near = s.slice(at, at + 3000);
  let depth = 0;
  let close = -1;
  for (let i = 0; i < Math.min(near.length, 1000); i++) {
    if (near[i] === '\\') i++;
    else if (near[i] === '[') depth++;
    else if (near[i] === ']' && --depth === 0) {
      close = i;
      break;
    }
  }
  if (close < 0 || near[close + 1] !== '(') return null;
  let open = 1;
  let end = close + 2;
  for (; end < near.length; end++) {
    if (near[end] === '(') open++;
    else if (near[end] === ')' && --open === 0) break;
    else if (near[end] === '\n') return null;
  }
  if (open) return null;
  const url = near.slice(close + 2, end).trim().split(/\s/)[0]!.replace(/^<|>$/g, '');
  return { label: near.slice(1, close), url, end: at + end + 1 };
}

export function parseInline(s: string, depth = 0): Inline[] {
  const out: Inline[] = [];
  const text = (t: string) => {
    const last = out.at(-1);
    if (!t) return;
    if (last?.type === 'text') last.text += t;
    else out.push({ type: 'text', text: t });
  };
  /** Marks without a partner in the rest of the text. */
  const alone = new Set<string>();
  const next = new RegExp(NEXT);
  let at = 0;
  for (let m = next.exec(s); m; m = next.exec(s)) {
    const [hit] = m;
    const i = m.index;
    let end = i + hit.length;
    let node: Inline | undefined;
    if (hit === '\n') node = { type: 'break' };
    else if (hit[0] === '\\') node = { type: 'text', text: hit[1]! };
    else if (hit[0] === '`') {
      const close = alone.has(hit) ? -1 : s.indexOf(hit, end);
      if (close < 0) alone.add(hit);
      else {
        node = { type: 'code', text: s.slice(end, close).trim() };
        end = close + hit.length;
      }
    } else if (hit.endsWith('[')) {
      const image = hit[0] === '!';
      const b = bracket(s, end - 1);
      const url = b && web(b.url);
      if (b && image && url) node = { type: 'image', url, alt: b.label };
      else if (b && !image && /^(nostr:)?(npub|nprofile|note|nevent|naddr)1/i.test(b.url)) node = { type: 'entity', uri: b.url };
      else if (b && !image && depth < DEEPEST) {
        const children = parseInline(b.label, depth + 1);
        // Without a usable address only the words are left.
        if (url) node = { type: 'link', url, children };
        else {
          text(s.slice(at, i));
          out.push(...children);
          at = next.lastIndex = b.end;
          continue;
        }
      }
      if (b && node) end = b.end;
    } else if (/^https?:/i.test(hit)) {
      // Punctuation at the end belongs to the sentence.
      let cut = hit.length;
      while (cut && /[.,;:!?'")\]*_~]/.test(hit[cut - 1]!) && !(hit[cut - 1] === ')' && hit.slice(0, cut).includes('('))) cut--;
      const url = web(hit.slice(0, cut));
      end = i + cut;
      if (url) node = { type: 'link', url, children: [{ type: 'text', text: hit.slice(0, cut) }] };
    } else if (hit in MARKS) {
      const mark = hit as keyof typeof MARKS;
      const word = mark[0] === '_';
      const opens = !!s[end] && !/\s/.test(s[end]!) && !(word && i > 0 && WORD.test(s[i - 1]!));
      if (opens && depth < DEEPEST && !alone.has(mark)) {
        let close = s.indexOf(mark, end + 1);
        // "**" is not the end of "*".
        for (let n = 0; close >= 0 && n < 20; n++) {
          const single = mark.length > 1 || (s[close + 1] !== mark && s[close - 1] !== mark);
          if (single && !/\s/.test(s[close - 1]!) && !(word && WORD.test(s[close + mark.length] ?? ''))) break;
          close = s.indexOf(mark, close + (single ? 1 : 2));
          if (n === 19) close = -1;
        }
        if (close < 0) alone.add(mark);
        else {
          node = { type: MARKS[mark], children: parseInline(s.slice(end, close), depth + 1) };
          end = close + mark.length;
        }
      }
    } else if (!WORD.test(s[i - 1] ?? '')) node = { type: 'entity', uri: hit };
    if (!node) continue;
    text(s.slice(at, i));
    if (node.type === 'text') text(node.text);
    else out.push(node);
    at = next.lastIndex = end;
  }
  text(s.slice(at));
  return out;
}

const ITEM = /^ {0,3}([-*+]|\d{1,9}[.)])(?:\s+(.*))?$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const HEAD = /^ {0,3}(#{1,6})\s+(.*)$/;
const RULE = /^ {0,3}(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/;
const TABLE = /^[\s|:-]*-[\s|:-]*$/;
const isRule = (l: string) => l.length < 200 && RULE.test(l);
const indent = (l: string) => l.length - l.trimStart().length;
const blank = (l: string) => !l.trim();

export function parseMarkdown(source: string): Block[] {
  const text = source.length > MOST ? source.slice(0, MOST) : source;
  return blocks(text.replace(/\r\n?/g, '\n').replace(/<br ?\/?>/gi, '\n').split('\n').map((l) => l.replace(/\t/g, '    ')), 0);
}

function blocks(lines: string[], depth: number): Block[] {
  const out: Block[] = [];
  let words: string[] = [];
  const flush = () => {
    if (words.length) out.push({ type: 'paragraph', children: parseInline(words.map((w) => w.trim()).join('\n')) });
    words = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (blank(line)) {
      flush();
      continue;
    }
    const fence = FENCE.exec(line)?.[1];
    if (fence) {
      flush();
      const body: string[] = [];
      for (i++; i < lines.length && !lines[i]!.trimStart().startsWith(fence); i++) body.push(lines[i]!);
      out.push({ type: 'code', text: body.join('\n') });
      continue;
    }
    // Underlined titles.
    if (words.length === 1 && /^ {0,3}(=+|-+) *$/.test(line)) {
      out.push({ type: 'heading', level: line.includes('=') ? 1 : 2, children: parseInline(words[0]!.trim()) });
      words = [];
      continue;
    }
    // A table keeps its columns when every letter is as wide as the next.
    if (words.length === 1 && words[0]!.includes('|') && line.includes('|') && TABLE.test(line)) {
      const rows = [words[0]!, line];
      words = [];
      while (i + 1 < lines.length && lines[i + 1]!.includes('|')) rows.push(lines[++i]!);
      out.push({ type: 'code', text: rows.join('\n') });
      continue;
    }
    const head = line.length < 2000 ? HEAD.exec(line) : null;
    if (head) {
      flush();
      out.push({ type: 'heading', level: head[1]!.length, children: parseInline(head[2]!.trim().replace(/ #{1,6}$/, '')) });
      continue;
    }
    if (isRule(line)) {
      flush();
      out.push({ type: 'rule' });
      continue;
    }
    if (depth < DEEPEST && /^ {0,3}>/.test(line)) {
      flush();
      const inner: string[] = [];
      for (; i < lines.length && !blank(lines[i]!); i++) inner.push(lines[i]!.replace(/^ {0,3}> ?/, ''));
      i--;
      out.push({ type: 'quote', blocks: blocks(inner, depth + 1) });
      continue;
    }
    const item = ITEM.exec(line);
    // In the middle of a paragraph "1984." is a year, not a list.
    if (item && depth < DEEPEST && (!words.length || !/^\d/.test(item[1]!) || /^1[.)]/.test(item[1]!))) {
      flush();
      const ordered = /^\d/.test(item[1]!);
      const items: string[][] = [];
      const base = indent(line);
      for (; i < lines.length; i++) {
        const l = lines[i]!;
        // Further in than the first item means a list inside this one.
        const it = isRule(l) || indent(l) >= base + 2 ? null : ITEM.exec(l);
        if (it && /^\d/.test(it[1]!) === ordered) items.push([it[2] ?? '']);
        else if (it) break;
        else if (blank(l)) {
          // Goes on after an empty line only when what follows belongs to the list.
          const after = lines[i + 1];
          if (after === undefined || blank(after) || !(/^ {2,}/.test(after) || (ITEM.test(after) && !isRule(after)))) break;
          items.at(-1)!.push('');
        } else if (/^ {2,}/.test(l)) items.at(-1)!.push(l.replace(/^ {2,4}/, ''));
        else if (HEAD.test(l.slice(0, 2000)) || FENCE.test(l) || /^ {0,3}>/.test(l)) break;
        else items.at(-1)!.push(l);
      }
      i--;
      out.push({ type: 'list', ordered, start: ordered ? parseInt(item[1]!, 10) : 1, items: items.map((x) => blocks(x, depth + 1)) });
      continue;
    }
    words.push(line);
  }
  flush();
  return out;
}
