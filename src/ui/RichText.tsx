import { Fragment, memo } from 'react';
import { links } from '../lib/links.ts';
import type { ParsedContent, Token } from '../nostr/content.ts';
import { useProfile } from '../nostr/hooks.ts';
import { Link } from './controls.tsx';
import css from './RichText.module.css';

export function Name({ pubkey }: { pubkey: string }) {
  return <>{useProfile(pubkey).name}</>;
}
const Mention = ({ pubkey }: { pubkey: string }) => (
  <Link to={links.profile(pubkey)} stop className={css['link']}>
    <Name pubkey={pubkey} />
  </Link>
);

function Piece({ t, interactive }: { t: Token; interactive: boolean }) {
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
        <a className={css['link']} href={t.url} target="_blank" rel="noopener noreferrer nofollow" onClick={(e) => e.stopPropagation()}>
          {t.label}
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
 * `inherit` keeps the surrounding text colour for links. `interactive={false}` for use inside a button.
 */
export const RichText = memo(function RichText({ content, inherit = false, interactive = true }: { content: ParsedContent; inherit?: boolean; interactive?: boolean }) {
  return (
    <span className={`${css['text']} ${inherit ? css['inherit'] : ''}`}>
      {content.tokens.map((t, i) => (
        <Fragment key={i}>
          <Piece t={t} interactive={interactive} />
        </Fragment>
      ))}
    </span>
  );
});
