import { describe, expect, it } from 'vitest';
import { parseInline, parseMarkdown, type Inline } from '@/lib/markdown';

const flat = (l: Inline[]): string => l.map((t) => ('children' in t ? `<${t.type}>${flat(t.children)}</>` : t.type === 'text' ? t.text : t.type === 'code' ? `\`${t.text}\`` : t.type === 'break' ? '|' : t.type === 'entity' ? `@${t.uri.slice(0, 10)}` : `!${t.url}`)).join('');
const inline = (s: string) => flat(parseInline(s));

describe('markdown', () => {
  it('reads marks inside a line', () => {
    expect(inline('a **bold _and_ more** b')).toBe('a <strong>bold <em>and</> more</> b');
    expect(inline('*one* and **two** and ~~three~~')).toBe('<em>one</> and <strong>two</> and <del>three</>');
    expect(inline('snake_case_name and 2 * 3 * 4')).toBe('snake_case_name and 2 * 3 * 4');
    expect(inline('**not closed')).toBe('**not closed');
    expect(inline('use `a * b` \\*here\\*')).toBe('use `a * b` *here*');
    expect(inline('one\ntwo')).toBe('one|two');
  });
  it('only lets web addresses become links', () => {
    expect(parseInline('[site](https://a.example/x_(y))')).toEqual([{ type: 'link', url: 'https://a.example/x_(y)', children: [{ type: 'text', text: 'site' }] }]);
    expect(inline('[click](javascript:alert(1)) now')).toBe('click now');
    expect(inline('![x](data:text/html,hi)')).not.toContain('!data');
    expect(inline('see https://a.example/b.')).toBe('see <link>https://a.example/b</>.');
    expect(inline('![alt](https://a.example/p.png "title")')).toBe('!https://a.example/p.png');
    expect(inline('[Sam](nostr:npub1sg6plzptd64u62a878hep2kev88swjh3tw00gjsfl8f237lmu63q0uf63m)')).toBe('@nostr:npub');
  });
  it('reads blocks', () => {
    const types = parseMarkdown('# Title\n\nWords\nmore\n\n- one\n- two\n  - deep\n\n1. a\n2. b\n\n> said\n> again\n\n```js\n# not a title\n```\n\n---\n\nUnder\n=====').map((b) => b.type);
    expect(types).toEqual(['heading', 'paragraph', 'list', 'list', 'quote', 'code', 'rule', 'heading']);
    const list = parseMarkdown('- one\n- two\n  - deep\n  - deeper')[0]!;
    expect(list.type === 'list' && list.items.map((x) => x.map((b) => b.type))).toEqual([['paragraph'], ['paragraph', 'list']]);
    expect(parseMarkdown('Born in\n1984. A year.').map((b) => b.type)).toEqual(['paragraph']);
    expect(parseMarkdown('a | b\n--|--\n1 | 2')).toEqual([{ type: 'code', text: 'a | b\n--|--\n1 | 2' }]);
  });
  it('is not held up by hostile input', () => {
    const at = performance.now();
    for (const s of ['*', '**', '_', '[', '![', '`', '> ', '- ', '(', '[a](', '#', '~~a', '*a', '_a', '\n- ', '-\n', '|\n', '- - ', '``` ', ' ']) parseMarkdown(s.repeat(200000 / s.length));
    expect(performance.now() - at).toBeLessThan(6000);
  });
});
