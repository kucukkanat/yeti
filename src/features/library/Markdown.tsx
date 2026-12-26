import { memo, useMemo, useState, type ReactNode } from 'react';
import { links, pathForEntity } from '@/app';
import { parseMarkdown, type Block, type Inline } from '@/lib/markdown';
import { parseContent, parseEntity, safeUrl } from '@/nostr';
import { Link, MediaGrid, Name, openMedia, Pressable, Quotes } from '@/ui';
import css from './library.module.css';

/** An article as React elements. Nothing in it can become markup. */
export const Markdown = memo(function Markdown({ source }: { source: string }) {
  const blocks = useMemo(() => parseMarkdown(source), [source]);
  return <Blocks blocks={blocks} />;
});

const Blocks = ({ blocks }: { blocks: Block[] }) => blocks.map((b, i) => <One key={i} block={b} />);

function One({ block: b }: { block: Block }) {
  switch (b.type) {
    case 'heading': {
      // The title of the article is the only first-level heading.
      const Tag = (['h2', 'h2', 'h3', 'h4', 'h5', 'h6'] as const)[b.level - 1]!;
      return (
        <Tag dir="auto">
          <Words items={b.children} />
        </Tag>
      );
    }
    case 'paragraph': {
      const only = b.children.length === 1 ? b.children[0] : undefined;
      if (only?.type === 'entity' && parseEntity(only.uri)?.type !== 'profile') return <Embed uri={only.uri} />;
      // Pictures hold blocks, which a <p> must not.
      return (
        <div className={css['p']} dir="auto">
          <Words items={b.children} />
        </div>
      );
    }
    case 'code':
      return (
        <pre data-noswipe="" tabIndex={0}>
          <code>{b.text}</code>
        </pre>
      );
    case 'quote':
      return (
        <blockquote>
          <Blocks blocks={b.blocks} />
        </blockquote>
      );
    case 'list': {
      const items = b.items.map((x, i) => (
        <li key={i} dir="auto">
          {x.length === 1 && x[0]!.type === 'paragraph' ? <Words items={x[0]!.children} /> : <Blocks blocks={x} />}
        </li>
      ));
      return b.ordered ? <ol start={b.start}>{items}</ol> : <ul>{items}</ul>;
    }
    case 'rule':
      return <hr />;
  }
}

function Words({ items }: { items: Inline[] }): ReactNode {
  return items.map((t, i) => <Word key={i} t={t} />);
}
function Word({ t }: { t: Inline }) {
  switch (t.type) {
    case 'text':
      return t.text;
    case 'break':
      return <br />;
    case 'strong':
      return <strong><Words items={t.children} /></strong>;
    case 'em':
      return <em><Words items={t.children} /></em>;
    case 'del':
      return <del><Words items={t.children} /></del>;
    case 'code':
      return <code>{t.text}</code>;
    case 'image':
      return <Picture url={t.url} alt={t.alt} />;
    case 'link': {
      const url = safeUrl(t.url);
      return url ? (
        <a href={url} target="_blank" rel="noopener noreferrer nofollow">
          <Words items={t.children} />
        </a>
      ) : (
        <Words items={t.children} />
      );
    }
    case 'entity':
      return <Mention uri={t.uri} />;
  }
}

function Mention({ uri }: { uri: string }) {
  const e = parseEntity(uri);
  if (!e) return uri;
  if (e.type === 'profile')
    return (
      <Link to={links.profile(e.pubkey)}>
        <Name pubkey={e.pubkey} />
      </Link>
    );
  const to = pathForEntity(uri);
  return to ? <Link to={to}>{e.type === 'address' && e.kind === 30023 ? 'an article' : 'a note'}</Link> : 'something from another app';
}
/** A note on a line of its own is shown, not just linked. */
function Embed({ uri }: { uri: string }) {
  const content = useMemo(() => parseContent({ content: uri.startsWith('nostr:') ? uri : `nostr:${uri}`, tags: [] }), [uri]);
  return (
    <div className={css['p']}>
      <Quotes content={content} />
    </div>
  );
}

function Picture({ url, alt }: { url: string; alt: string }) {
  const [broken, setBroken] = useState(false);
  const src = safeUrl(url);
  if (!src || broken) return <em>{alt || 'A picture that is not available'}</em>;
  if (/\.(mp4|webm|mov|m4v)$/i.test(new URL(src).pathname)) return <MediaGrid media={[{ url: src, kind: 'video' }]} />;
  return (
    <Pressable className={css['picture']} aria-label={alt ? `Open picture: ${alt}` : 'Open picture'} onClick={(e) => openMedia([{ url: src, kind: 'image', ...(alt ? { alt } : {}) }], 0, e.currentTarget)}>
      <img src={src} alt={alt} loading="lazy" decoding="async" draggable={false} onError={() => setBroken(true)} />
    </Pressable>
  );
}
