import { useEffect, useMemo, useRef, useState } from 'react';
import { shareUrl } from '@/lib/base';
import { lookUpAddress, type Lookup } from '@/lib/nip05';
import { links, nav, Redirect, useRoute } from '@/app';
import { client, isHex64, Kind, nprofile, npub, parseEntity, useContacts, useEvent, useEvents, useIsFollowing, useIsMuted, useMe, useProfile, useTimeline, type NostrEvent } from '@/nostr';
import { ActionSheet, AddToList, authorColor, Button, EmptyState, Group, Icon, IconButton, Link, NoteRow, Row, Screen, Spinner, askToJoin, toast, toastError } from '@/ui';
import { burst, haptic, hop, move } from '@/ui/motion';
import css from './account.module.css';
import { copy } from './parts.tsx';
import { ProfileHead } from './ProfileHead.tsx';

/** A person: yourself or anyone else. */
export default function ProfileScreen() {
  const { id } = useRoute<{ id: string }>().params;
  const e = parseEntity(id);
  if (!e && /^([\w.+-]+@)?([\w-]+\.)+[a-z]{2,}$/i.test(id)) return <ByAddress key={id} address={id.includes('@') ? id : `_@${id}`} />;
  if (e?.type === 'event') return <Redirect to={links.note({ id: e.id, ...(e.author ? { pubkey: e.author } : {}) }, e.relays)} />;
  if (e?.type !== 'profile')
    return (
      <Screen title="Profile">
        <EmptyState pose="shrug" title="This link is broken" />
      </Screen>
    );
  return <Person pubkey={e.pubkey} hints={e.relays} />;
}

/** name@domain: the domain knows who that is. */
function ByAddress({ address }: { address: string }) {
  const [hit, setHit] = useState<Lookup>();
  useEffect(() => {
    let on = true;
    void lookUpAddress(address.toLowerCase()).then((r) => on && setHit(r));
    return () => void (on = false);
  }, [address]);
  if (hit?.state === 'found') return <Person pubkey={hit.pubkey} hints={hit.relays} />;
  return (
    <Screen title="Profile">
      {!hit ? (
        <Spinner />
      ) : (
        <EmptyState pose="search" title={hit.state === 'missing' ? 'Nobody by that address' : 'That address is not answering'} action={<Button onClick={() => nav.push(links.search(address.split('@')[0] === '_' ? address.slice(2) : address))}>Search instead</Button>} />
      )}
    </Screen>
  );
}

function Person({ pubkey, hints }: { pubkey: string; hints: string[] }) {
  const profile = useProfile(pubkey);
  const me = useMe();
  const muted = useIsMuted(pubkey);
  const theirs = useContacts(pubkey);
  useEffect(() => client.needPerson(pubkey, true), [pubkey]);
  const extras = useEvents({ kinds: [Kind.Pins, Kind.Article], authors: [pubkey], limit: 30 }).events;
  const pins = useMemo(() => pinnedNotes(extras), [extras]);
  const articles = extras.filter((x) => x.kind === Kind.Article).length;
  const avatar = useRef<HTMLDivElement>(null);
  const { timeline, state } = useTimeline(`profile:${pubkey}`, { filter: { kinds: [1, 6, 1068], authors: [pubkey] }, hints });
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!end.current || !timeline) return;
    const o = new IntersectionObserver(([x]) => x?.isIntersecting && timeline.loadMore(), { rootMargin: '900px' });
    o.observe(end.current);
    return () => o.disconnect();
    // Looking again after each page covers pages that are shorter than the screen.
  }, [timeline, state.items.length]);

  const setMuted = (on: boolean) => {
    haptic();
    client.actions.setMuted(pubkey, on).then(() => toast(on ? `You will not see ${profile.name} any more` : `${profile.name} is back`, on ? { action: { label: 'Undo', run: () => setMuted(false) } } : {}), toastError);
  };
  const share = async () => {
    const url = shareUrl(links.profile(pubkey));
    if (typeof navigator.share !== 'function') return void copy(url, 'Link copied');
    await navigator.share({ title: profile.name, url }).catch(() => undefined);
  };
  const more = () =>
    nav.present(
      <ActionSheet
        title={profile.name}
        actions={[
          { label: 'Share profile', icon: 'share', now: true, run: () => void share() },
          { label: 'Copy address', detail: npub(pubkey).slice(0, 20) + '…', icon: 'copy', now: true, run: () => void copy(`nostr:${nprofile(pubkey, client.router.writeRelays(pubkey) ?? [])}`) },
          ...(me ? [{ label: 'Add to a list', icon: 'list' as const, run: () => nav.present(<AddToList pubkey={pubkey} />, 'Lists') }] : []),
          ...(pubkey === me ? [] : [{ label: muted ? 'Unmute' : 'Mute', detail: muted ? 'Show their notes again' : 'Hide their notes and replies. They are not told.', icon: 'mute' as const, danger: !muted, run: () => setMuted(!muted) }]),
          ...(pubkey === me || !me ? [] : [{ label: 'Report', icon: 'flag' as const, danger: true, run: () => void import('@/ui/note/sheets').then((m) => nav.present(<m.ReportSheet pubkey={pubkey} />, 'Report'), toastError) }]),
        ]}
      />,
      'Profile options',
    );

  return (
    <Screen title={profile.name} titleNode="" action={<IconButton icon="more" label="More" onClick={more} />}>
      <div style={{ height: 12 }} />
      <ProfileHead
        profile={profile}
        avatarRef={avatar}
        action={
          pubkey === me ? (
            <Button look="soft" onClick={() => nav.push(links.editProfile)}>
              Edit profile
            </Button>
          ) : (
            !muted && <FollowButton pubkey={pubkey} name={profile.name} onFollow={() => avatar.current && void hop(avatar.current, 1.1)} />
          )
        }
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0 16px', flexWrap: 'wrap', minHeight: 44 }}>
          {theirs.length > 0 && (
            <Link to={links.following(pubkey)} className={css['quiet']}>
              Following {theirs.length}
            </Link>
          )}
          <Link to={links.followers(pubkey)} className={css['quiet']}>
            Followers
          </Link>
          {pubkey !== me && me && theirs.includes(me) && <span className={css['quiet']}>Follows you</span>}
          {pubkey !== me && !muted && (
            <Link to={links.chat(pubkey)} style={{ display: 'inline-flex', gap: 6, alignItems: 'center', minHeight: 44, marginLeft: 'auto', fontWeight: 800 }}>
              <Icon name="chat" size={21} />
              Message
            </Link>
          )}
        </div>
      </ProfileHead>
      {muted ? (
        <EmptyState pose="sleep" title="You muted this person" action={<Button look="soft" onClick={() => setMuted(false)}>Unmute</Button>}>
          Their notes stay hidden. They are not told.
        </EmptyState>
      ) : (
        <>
          {articles > 0 && (
            <Group>
              <Row to={links.articlesBy(pubkey)} start={<Icon name="article" />} title="Articles" end={<Icon name="forward" size={20} />} />
            </Group>
          )}
          {pins.map((p) => (
            <Pinned key={p.id} {...p} author={pubkey} />
          ))}
          {state.items.map((i) => i.event && <Note key={i.id} note={i.event} by={i.repost ? pubkey : undefined} />)}
          {!state.items.length && state.status === 'loading' && <Spinner />}
          {!state.items.length && state.status !== 'loading' && (
            <EmptyState pose="sleep" title={state.offline ? 'You are offline' : 'No notes yet'}>
              {state.offline ? 'Their notes appear when you are back.' : 'When they post something, it shows up here.'}
            </EmptyState>
          )}
          {state.loadingMore && <Spinner label="Loading older notes" />}
          <div ref={end} />
        </>
      )}
    </Screen>
  );
}
/** The latest first. The list itself is written by the person; whether the notes are theirs is checked where they are shown. */
function pinnedNotes(events: NostrEvent[]) {
  const tags = events.find((e) => e.kind === Kind.Pins)?.tags ?? [];
  const pins = new Map(tags.flatMap((t) => (t[0] === 'e' && isHex64(t[1]) ? [[t[1], t[2]] as const] : [])));
  return [...pins].slice(-5).reverse().map(([id, relay]) => ({ id, relay }));
}
function Pinned({ id, relay, author }: { id: string; relay: string | undefined; author: string }) {
  const note = useEvent(id, relay ? [relay] : undefined, author);
  if (note?.pubkey !== author || note.kind !== Kind.Note) return null;
  return (
    <section aria-label="Pinned note" data-pinned="">
      <p className={css['pinned']}>
        <Icon name="pin" size={16} /> Pinned
      </p>
      <NoteRow note={note} />
    </section>
  );
}
const Note = ({ note, by }: { note: NostrEvent; by: string | undefined }) => <NoteRow note={note} {...(by ? { repostedBy: by } : {})} />;

/** Turns into a tick when it worked out. */
function FollowButton({ pubkey, name, onFollow }: { pubkey: string; name: string; onFollow(): void }) {
  const on = useIsFollowing(pubkey);
  const label = useRef<HTMLSpanElement>(null);
  const toggle = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (!client.session.account) return askToJoin();
    const r = e.currentTarget.getBoundingClientRect();
    haptic(on ? 'tick' : 'success');
    if (label.current) void move(label.current).set({ scale: 0.55 }).to({ scale: 1 }, { spring: 'bouncy' });
    if (!on) {
      burst(r.left + r.width / 2, r.top + r.height / 2, [authorColor(pubkey).body, authorColor(pubkey).light], 12);
      onFollow();
    }
    client.actions[on ? 'unfollow' : 'follow']([pubkey]).catch(toastError);
  };
  return (
    <Button look={on ? 'soft' : 'primary'} aria-pressed={on} aria-label={on ? `Following ${name}` : `Follow ${name}`} onClick={toggle}>
      <span ref={label} style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
        {on && <Icon name="check" size={18} stroke={2.6} />}
        {on ? 'Following' : 'Follow'}
      </span>
    </Button>
  );
}
