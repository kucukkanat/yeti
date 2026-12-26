import { links } from '@/app';
import { shortTime } from '@/lib/time';
import { Avatar, authorTint, Link, Name } from '@/ui';
import type { Article } from './article.ts';
import css from './library.module.css';

export function ArticleCard({ article: a }: { article: Article }) {
  const { pubkey } = a.event;
  return (
    <Link to={links.article({ pubkey, identifier: a.identifier })} className={css['card']} {...authorTint(pubkey)}>
      <span className={css['cardWords']}>
        <b className={css['cardTitle']}>{a.title}</b>
        {a.summary && <span className={css['summary']}>{a.summary}</span>}
        <span className={css['meta']}>
          <Avatar pubkey={pubkey} size={24} />
          <span>
            <Name pubkey={pubkey} />, {shortTime(a.at)}, {a.minutes} min
          </span>
        </span>
      </span>
      {a.image && <img className={css['thumb']} src={a.image} alt="" loading="lazy" decoding="async" draggable={false} />}
    </Link>
  );
}
