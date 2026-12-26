import { describe, expect, it } from 'vitest';
import { parseContent } from '@/nostr/content';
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
