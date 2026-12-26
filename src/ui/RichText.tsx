import { Fragment, memo } from 'react';
import { links } from '../lib/links.ts';
import type { ParsedContent, Token } from '../nostr/content.ts';
import { useProfile } from '../nostr/hooks.ts';
import { Link } from './controls.tsx';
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

function Piece({ t, interactive, chips }: { t: Token; interactive: boolean; chips: boolean }) {
  switch (t.type) {
    case 'text':
      return <>{t.text}</>;
    case 'break':
      return <br />;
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
              <span>{t.label.split(/[/?]/)[0]}</span>
            </>
          ) : (
            t.label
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
    <span className={`${css['text']} ${inherit ? css['inherit'] : ''}`}>
      {content.tokens.map((t, i) => (
        <Fragment key={i}>
          <Piece t={t} interactive={interactive} chips={chips} />
        </Fragment>
      ))}
    </span>
  );
});
