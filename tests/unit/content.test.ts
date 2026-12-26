import { describe, expect, it } from 'vitest';
import { isNoise, parseContent } from '@/nostr/content';
import { describeEvent } from '@/nostr/kinds';
import { nevent, npub, parseEntity } from '@/nostr/entities';
import { parseProfile, safeUrl } from '@/nostr/profile';
import { noteEncode, nsecEncode } from 'nostr-tools/nip19';
import { someone } from './helpers';

const parse = (content: string, tags: string[][] = []) => parseContent({ content, tags });

describe('parseContent', () => {
  it('separates media from text and reserves its space', () => {
    const p = parse('Snow.\nhttps://x.example/a.jpg', [['imeta', 'url https://x.example/a.jpg', 'dim 1200x800', 'alt A shed', 'blurhash LKO2']]);
    expect(p.tokens).toEqual([{ type: 'text', text: 'Snow.' }]);
    expect(p.media).toEqual([{ url: 'https://x.example/a.jpg', kind: 'image', width: 1200, height: 800, alt: 'A shed', blurhash: 'LKO2' }]);
  });
  it('leaves sentence punctuation out of links', () => {
    const links = (s: string) => parse(s).tokens.flatMap((t) => (t.type === 'link' ? [t.url] : []));
    expect(links('See https://a.example/x. Or (https://b.example/y_(z)).')).toEqual(['https://a.example/x', 'https://b.example/y_(z)']);
  });
  it('finds mentions, quotes and topics but not look-alikes', () => {
    const { pk } = someone();
    const id = 'a'.repeat(64);
    const p = parse(`hi nostr:${npub(pk)}, see nostr:${nevent(id)} #Bread #1 a#b https://x.example/#frag`);
    expect(p.tokens.map((t) => t.type)).toEqual(['text', 'mention', 'text', 'quote', 'text', 'topic', 'text', 'link']);
    expect(p.tokens[5]).toEqual({ type: 'topic', tag: 'bread', label: '#Bread' });
  });
  it('never links to script or data URLs', () => {
    const p = parse('javascript:alert(1) data:text/html,x <img src=x onerror=1>');
    expect(p.tokens).toHaveLength(1);
    expect(p.tokens[0]!.type).toBe('text');
    expect(safeUrl('javascript:alert(1)')).toBeUndefined();
    expect(safeUrl(' https://ok.example ')).toBe('https://ok.example/');
  });
  it('collapses walls of blank lines', () => {
    expect(parse('a\n\n\n\n\n\nb').tokens.filter((t) => t.type === 'break')).toHaveLength(2);
  });
});

describe('what real notes contain', () => {
  const types = (s: string, tags?: string[][]) => parse(s, tags).tokens.map((t) => t.type);
  it('moves lists of topics out of the text, at either end', () => {
    const p = parse('Egret at dawn #photography #bird\n#Nature #bird');
    expect(p.tokens).toEqual([{ type: 'text', text: 'Egret at dawn ' }]);
    expect(p.topics.map((t) => t.label)).toEqual(['#photography', '#bird', '#Nature']);
    expect(parse('#a1 #b #c\n\nHello').tokens).toEqual([{ type: 'text', text: 'Hello' }]);
    const wall = parse('#animal #wildlife #nostr https://x.example/a.jpg');
    expect([wall.tokens.length, wall.topics.length, wall.media.length, wall.text]).toEqual([0, 3, 1, '#animal #wildlife #nostr']);
    // Part of a sentence.
    expect(types('I love #bread and #butter')).toEqual(['text', 'topic', 'text', 'topic']);
    expect(types(`#a1 #b #c nostr:${noteEncode('a'.repeat(64))}`)).toEqual(['quote']);
  });
  it('shows custom emoji only when the note brings a safe picture', () => {
    expect(parse('hey :cat: :dog: 10:30:15', [['emoji', 'cat', 'https://x.example/cat.png'], ['emoji', 'dog', 'javascript:1']]).tokens).toEqual([
      { type: 'text', text: 'hey ' },
      { type: 'emoji', name: ':cat:', url: 'https://x.example/cat.png' },
      { type: 'text', text: ' :dog: 10:30:15' },
    ]);
  });
  it('reads content warnings', () => {
    expect(parse('x', [['content-warning', 'spoiler']]).warning).toBe('spoiler');
    expect(parse('x', [['content-warning']]).warning).toBe('');
    expect(parse('x', [['t', 'NSFW']]).warning).toBe('Adult content');
    expect(parse('x').warning).toBeUndefined();
  });
  it('knows emoji, single links and direction', () => {
    expect(parse('🔥 👩‍👧').solo).toBe('emoji');
    expect(parse('👍 ok').solo).toBeUndefined();
    expect(parse('123').solo).toBeUndefined();
    expect(parse('https://github.com/a/b').solo).toBe('link');
    expect(parse('שלום world').rtl).toBe(true);
    expect(parse('🎉 world مرحبا').rtl).toBeUndefined();
  });
  it('understands Markdown links without letting them lie', () => {
    expect(parse('see [the docs](https://x.example/d) now').tokens[1]).toEqual({ type: 'link', url: 'https://x.example/d', label: 'the docs', named: true });
    expect(parse('[paypal.com](https://evil.example/)').tokens[0]).toMatchObject({ label: 'evil.example' });
    expect(parse('### Results\n**Won** 2 ** 3, # of games').text).toBe('Results\nWon 2 ** 3, # of games');
    expect(parse('![alt](https://x.example/a.png)').media).toHaveLength(1);
  });
  it('shortens invoices and encoded data, and tames stacked accents', () => {
    const { text } = parse(`pay lnbc${'a1'.repeat(200)} thanks`);
    expect(text.length).toBeLessThan(50);
    expect(parse(`a${'\u0301'.repeat(80)}`).text.length).toBe(5);
    expect(parse('長い文章'.repeat(60)).text).toHaveLength(240);
  });
  it('resolves mentions written by position', () => {
    const { pk } = someone();
    expect(types('hi #[0] and #[5]', [['p', pk]])).toEqual(['text', 'mention', 'text']);
  });
  it('takes files without an ending for pictures when the note says so', () => {
    expect(parse('https://x.example/abc', [['imeta', 'url https://x.example/abc', 'dim 10x20']]).media[0]).toMatchObject({ kind: 'image', height: 20 });
  });
  it('tells notes from data', () => {
    const noise = (content: string, tags: string[][] = []) => isNoise({ kind: 1, content, tags });
    expect(noise('{"temp":21}')).toBe(true);
    expect(noise('  ')).toBe(true);
    expect(noise('[not json]')).toBe(false);
    expect(noise('{shrug}')).toBe(false);
  });
});

describe('quoting something that is not a note', () => {
  const a = someone();
  it('says what it is and never shows raw data', () => {
    expect(describeEvent(a.sign(30023, '# Long **text**', [['title', 'On bread'], ['summary', 'Flour'], ['image', 'https://x.example/b.jpg']]))).toEqual({ what: 'Article', title: 'On bread', text: 'Flour', image: 'https://x.example/b.jpg' });
    expect(describeEvent(a.sign(30078, '{"a":1}')).text).toBe('');
    expect(describeEvent(a.sign(9735, '', [['description', JSON.stringify({ content: 'Great post' })]]))).toMatchObject({ what: 'Payment', text: 'Great post' });
    expect(describeEvent(a.sign(12345, '', [['alt', 'A chess move']]))).toMatchObject({ what: 'Something from another app', text: 'A chess move' });
  });
});

describe('entities', () => {
  it('leaves no gap where a quote was taken out of the end', () => {
    const { tokens } = parseContent({ content: `look at this\n\nnostr:${noteEncode('a'.repeat(64))}\n\u200b\n`, tags: [] });
    expect(tokens.map((t) => t.type)).toEqual(['text', 'quote']);
  });
  it('refuses secrets', () => {
    expect(parseEntity(nsecEncode(someone().sk))).toBeNull();
    expect(parseEntity('npub1garbage')).toBeNull();
  });
});

describe('parseProfile', () => {
  it('survives junk and strips direction tricks from names', () => {
    const a = someone();
    expect(parseProfile(a.pk, a.sign(0, 'not json')).named).toBe(false);
    const p = parseProfile(a.pk, a.sign(0, JSON.stringify({ display_name: 'Ma\u202era\n L', picture: 'javascript:1', nip05: '_@x.example', about: 5 })));
    expect(p).toMatchObject({ name: 'Ma ra L', address: 'x.example', about: '' });
    expect(p.picture).toBeUndefined();
  });
});

describe('hostile text', () => {
  const N = 39000;
  const fill = (unit: string, head = '', tail = '') => head + unit.repeat(Math.floor(N / unit.length)) + tail;
  it.each([
    ['closing brackets', fill(')', 'https://a.b/')],
    ['mixed brackets', fill('()', 'https://a.b/', fill(')').slice(0, 900))],
    ['punctuation', fill('.', 'https://a.b/')],
    ['open pictures', fill('![')],
    ['open links', fill('[a')],
    ['half links', fill('[a](https://a.b/x')],
    ['half pictures', fill('![a](https://a.b/x')],
    ['one endless link', fill('x', '[a](https://a.b/')],
    ['many links', fill('https://a.b/c ')],
    ['hashtags', fill('#a ')],
    ['joined hashtags', fill('#a')],
    ['colons', fill(':a')],
    ['almost emoji codes', fill('a', ':')],
    ['blank lines', fill('\n', 'a', 'b')],
    ['spaces', fill(' ', 'a', 'b')],
    ['spaces and lines', fill(' \n', 'a', 'b')],
    ['tabs before lines', fill('\t ', 'a', '\nb')],
    ['nostr ids', fill('npub1' + 'q'.repeat(58) + ' ')],
    ['one endless id', fill('q', 'npub1')],
    ['emoji', fill('\u{1F44D}\u{1F3FD}')],
    ['joiners', fill('\u200d')],
    ['one word', fill('a')],
    ['codes', fill('ab12', 'lnbc')],
    ['old mentions', fill('#[0]')],
    ['quotes and marks', fill('*_`~>')],
    ['braces', fill('{"a":')],
  ])('%s are read quickly', (_name, content) => {
    const t = performance.now();
    parseContent({ content, tags: [['imeta', 'url https://a.b/c']] });
    expect(performance.now() - t).toBeLessThan(400);
  });
});
