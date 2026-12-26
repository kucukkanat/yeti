import { Fragment, memo, useState } from 'react';
import { links } from '../lib/links.ts';
import type { ParsedContent, Token } from '../nostr/content.ts';
import { useProfile } from '../nostr/hooks.ts';
import { Link, Pressable } from './controls.tsx';
import { Icon } from './Icon.tsx';
import css from './RichText.module.css';

export function Name({ pubkey }: { pubkey: string }) {
  return <>{useProfile(pubkey).name}</>;
}
const Mention = ({ pubkey }: { pubkey: string }) => (
  <Link to={links.profile(pubkey)} stop className={css['link']}>
    <Name pubkey={pubkey} />
  </Link>
);

/** Breaks between the parts of an address, not inside a word. */
const Address = ({ label }: { label: string }) =>
  label.split(/(?<=[/?&])/).map((part, i) => (
    <Fragment key={i}>
      {i > 0 && <wbr />}
      {part}
    </Fragment>
  ));

/** Falls back to its code when the picture does not load. */
export function Emoji({ name, url }: { name: string; url: string }) {
  const [broken, setBroken] = useState(false);
  return broken ? <>{name}</> : <img className={css['emoji']} src={url} alt={name} title={name} loading="lazy" decoding="async" draggable={false} onError={() => setBroken(true)} />;
}

const FEW = 3;
/** The list of topics that came with a note: the first few, the rest on request. */
function Topics({ topics, interactive }: { topics: ParsedContent['topics']; interactive: boolean }) {
  const [all, setAll] = useState(false);
  const some = all || topics.length <= FEW + 1 ? topics : topics.slice(0, FEW);
  return (
    <span className={css['topics']} data-topics="">
      {some.map((t) =>
        interactive ? (
          <Link key={t.tag} to={links.topic(t.tag)} stop className={css['topic']}>
            {t.label}
          </Link>
        ) : (
          <span key={t.tag}>{t.label}</span>
        ),
      )}
      {some.length < topics.length &&
        (interactive ? (
          <Pressable
            className={css['topic']}
            aria-label={`Show ${topics.length - some.length} more topics`}
            onClick={(e) => {
              e.stopPropagation();
              setAll(true);
            }}
          >
            +{topics.length - some.length}
          </Pressable>
        ) : (
          <span>+{topics.length - some.length}</span>
        ))}
    </span>
  );
}

function Piece({ t, interactive, chips, solo }: { t: Token; interactive: boolean; chips: boolean; solo: boolean }) {
  switch (t.type) {
    case 'text':
      return <>{t.text}</>;
    case 'break':
      return <br />;
    case 'emoji':
      return <Emoji name={t.name} url={t.url} />;
    case 'mention':
      return interactive ? <Mention pubkey={t.pubkey} /> : <b><Name pubkey={t.pubkey} /></b>;
    case 'topic':
      return interactive ? <Link to={links.topic(t.tag)} stop className={css['link']}>{t.label}</Link> : <b>{t.label}</b>;
    case 'link':
      return interactive ? (
        <a className={css[chips ? 'chip' : 'link']} title={chips ? t.url : undefined} href={t.url} target="_blank" rel="noopener noreferrer nofollow" onClick={(e) => e.stopPropagation()}>
          {chips ? (
            <>
              <Icon name="link" size={18} />
              <span>{t.named || solo ? t.label : t.label.split(/[/?]/)[0]}</span>
            </>
          ) : (
            <Address label={t.label} />
          )}
        </a>
      ) : (
        <b>{t.label}</b>
      );
    case 'quote':
      // Drawn as a card by the note component; see parseContent(...).tokens.
      return null;
  }
}

/**
 * Text of a note. Every piece is a React text node or a vetted link; content can never become markup.
 * `chips` draws links as small buttons with the name of the site, for text set in poster sizes.
 * `inherit` keeps the surrounding text colour for links. `interactive={false}` for use inside a button.
 */
export const RichText = memo(function RichText({ content, inherit = false, interactive = true, chips = false }: { content: ParsedContent; inherit?: boolean; interactive?: boolean; chips?: boolean }) {
  return (
    <span className={[css['text'], inherit && css['inherit'], content.solo === 'emoji' && css['jumbo'], content.rtl && css['rtl']].filter(Boolean).join(' ')} dir={content.rtl ? 'rtl' : undefined}>
      {content.tokens.map((t, i) => (
        <Fragment key={i}>
          <Piece t={t} interactive={interactive} chips={chips} solo={content.solo === 'link'} />
        </Fragment>
      ))}
      {content.topics.length > 0 && <Topics topics={content.topics} interactive={interactive} />}
    </span>
  );
});
