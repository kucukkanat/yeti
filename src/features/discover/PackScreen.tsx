import { useLayoutEffect, useRef } from 'react';
import { shareUrl } from '@/lib/base';
import { links, nav, useRoute } from '@/app';
import { client, naddr, parseEntity, useEvents, useProfile } from '@/nostr';
import { ActionSheet, Avatar, calm, EmptyState, Group, IconButton, Link, move, Screen, toast, toastError } from '@/ui';
import css from './discover.module.css';
import { Bones, FollowAll, PersonRow, plural } from './parts.tsx';
import { readPack, type Pack } from './suggest.ts';

export default function PackScreen() {
  const e = parseEntity(useRoute<{ id: string }>().params.id);
  const address = e?.type === 'address' && e.kind === 39089 ? e : null;
  const { events, ready } = useEvents(address && { kinds: [address.kind], authors: [address.pubkey], '#d': [address.identifier] });
  if (!address)
    return (
      <Screen title="Follow pack">
        <EmptyState pose="shrug" title="This link is broken">
          Ask for it again.
        </EmptyState>
      </Screen>
    );
  const pack = events[0] && readPack(events[0]);
  if (!pack)
    return (
      <Screen title="Follow pack">
        {ready ? (
          <EmptyState pose="search" title="Pack not found">
            It may have been deleted, or its server is not answering.
          </EmptyState>
        ) : (
          <Group>
            <Bones rows={6} />
          </Group>
        )}
      </Screen>
    );
  return <Opened pack={pack} />;
}

function Opened({ pack }: { pack: Pack }) {
  const crowd = useRef<HTMLDivElement>(null);
  const author = useProfile(pack.author);
  const people = pack.people.filter((p) => !client.actions.isMuted(p));
  // The faces tumble in and settle in a row.
  useLayoutEffect(() => {
    if (calm()) return;
    [...(crowd.current?.children ?? [])].forEach((c, i) => {
      void move(c as HTMLElement)
        .set({ y: -46 - (i % 3) * 18, x: ((i * 37) % 40) - 20, rotate: ((i * 53) % 60) - 30, opacity: 0 })
        .to({ x: 0, y: 0, rotate: 0, opacity: 1 }, { spring: 'heavy', delay: 90 + Math.min(i, 14) * 34 });
    });
  }, []);
  const share = async () => {
    const url = shareUrl(links.pack(pack.author, pack.identifier));
    try {
      if (typeof navigator.share === 'function') await navigator.share({ title: pack.title, url });
      else {
        await navigator.clipboard.writeText(url);
        toast('Link copied');
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toastError(e, 'The link could not be copied.');
    }
  };
  const copyAddress = () =>
    navigator.clipboard.writeText(`nostr:${naddr(39089, pack.author, pack.identifier)}`).then(
      () => toast('Address copied'),
      (e: unknown) => toastError(e, 'The address could not be copied.'),
    );
  const more = () =>
    nav.present(
      <ActionSheet
        title={pack.title}
        actions={[
          { label: 'Share pack', icon: 'share', now: true, run: () => void share() },
          { label: 'Copy address', detail: 'For other apps', icon: 'copy', now: true, run: () => void copyAddress() },
        ]}
      />,
      'Pack options',
    );
  return (
    <Screen title={pack.title || 'Follow pack'} titleNode="" action={<IconButton icon="more" label="More" onClick={more} />}>
      <div data-pack="">
        <div className={css['head']}>
          <div ref={crowd} className={css['crowd']}>
            {people.slice(0, 14).map((p) => (
              <span key={p} data-face="">
                <Avatar pubkey={p} size={52} />
              </span>
            ))}
          </div>
          <h2 className={css['bigTitle']}>{pack.title || 'Follow pack'}</h2>
          {pack.about && <p>{pack.about}</p>}
          <p className={css['sub']}>
            {plural(people.length, 'person', 'people')}, picked by{' '}
            <Link to={links.profile(pack.author)}>
              <b>{author.name}</b>
            </Link>
          </p>
          <FollowAll people={people} wide />
        </div>
        <Group>
          {people.map((p) => (
            <PersonRow key={p} pubkey={p} />
          ))}
        </Group>
      </div>
    </Screen>
  );
}
