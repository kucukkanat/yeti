import { startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { links, nav, Redirect, useRoute } from '@/app';
import { client, Kind, parseContent, parseEntity, tagValue, useMe, isHex64, useEvent, useProfile, useThread, type NostrEvent } from '@/nostr';
import { longTime } from '@/lib/time';
import { Avatar, Button, calm, EmptyState, flip, haptic, IconButton, InputBar, Link, MediaGrid, move, NoteActions, NoteMenu, NoteTime, PollBox, Quotes, RichText, Screen, Sensitive, Spinner, toastError, useFeedMode, useScreen } from '@/ui';
import { draftKey, drafts, signing } from './drafts';
import { ReplyItem } from './ReplyItem';
import { ReactionLine } from './ReactionLine';
import { useMentions } from './useMentions';
import css from './thread.module.css';

export default function ThreadScreen() {
  const { params, query } = useRoute<{ id: string }>();
  // A bare id on this address is a note; elsewhere it is a person.
  const entity = isHex64(params.id) ? ({ type: 'event' as const, id: params.id, relays: [], author: undefined }) : parseEntity(params.id);
  if (entity?.type === 'profile') return <Redirect to={links.profile(entity.pubkey)} />;
  if (entity?.type !== 'event')
    return (
      <Screen title="Note">
        <EmptyState pose="shrug" title="This link is broken">
          Ask for it again, or open the note from a profile.
        </EmptyState>
      </Screen>
    );
  return <Conversation id={entity.id} hints={entity.relays} replying={query.has('reply')} {...(entity.author ? { author: entity.author } : {})} />;
}

/** Long conversations open in parts, so the screen slides in without a hitch. */
const PART = 40;
/** More than fit on a screen. The rest of the first part follows once the screen has arrived. */
const FIRST = 8;

function Conversation({ id, hints, author, replying }: { id: string; hints: string[]; author?: string; replying: boolean }) {
  const { focus, ancestors, replies, status } = useThread(id, hints, author);
  const me = useMe();
  const mode = useFeedMode();
  const [text, setText] = useState('');
  const [target, setTarget] = useState<NostrEvent>();
  const [limit, setLimit] = useState(FIRST);
  useEffect(() => {
    const t = setTimeout(() => startTransition(() => setLimit((n) => Math.max(n, PART))), 480);
    return () => clearTimeout(t);
  }, []);
  const body = useRef<HTMLDivElement>(null);
  const focusRef = useRef<HTMLElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  const to = target ?? focus;
  const { name } = useProfile(to?.pubkey ?? author ?? id);
  const mentions = useMentions(text, setText, () => foot.current?.querySelector('textarea') ?? null);

  // Deleted from its own screen: nothing is left to look at.
  const { close, active } = useScreen();
  const held = useEvent(id);
  const had = useRef(false);
  useEffect(() => {
    if (had.current && !held && active) close();
    had.current = !!held;
  }, [held, active, close]);

  // What was typed comes back after a reload or a refused signature.
  const key = draftKey({ reply: id });
  const { named, setNamed } = mentions;
  const [wanted, setWanted] = useState<string>();
  const latest = useRef({ text, named, to: target?.id, sending: false });
  useEffect(() => {
    Object.assign(latest.current, { text, named, to: target?.id });
  });
  useEffect(() => {
    if (!me) return;
    let live = true;
    let ready = false;
    const now = latest.current;
    let saved = '';
    void drafts
      .load(me, key)
      .then((d) => {
        if (!live || !d?.text || now.text) return;
        saved = d.text;
        now.text = d.text;
        setText(d.text);
        setNamed(d.named);
        setWanted(d.to);
      })
      .catch(() => undefined)
      .finally(() => (ready = true));
    const save = () => {
      if (!ready || now.sending || now.text === saved) return;
      saved = now.text;
      void (now.text.trim() ? drafts.save(me, key, { text: now.text, named: now.named, ...(now.to ? { to: now.to } : {}) }) : drafts.clear(me, key)).catch(() => undefined);
    };
    const timer = setInterval(save, 600);
    document.addEventListener('visibilitychange', save);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', save);
      save();
    };
  }, [me, key, setNamed]);
  const answered = wanted && !target ? replies.find((r) => r.event.id === wanted)?.event : undefined;
  if (answered) {
    setTarget(answered);
    setWanted(undefined);
  }

  const input = () => foot.current?.querySelector<HTMLTextAreaElement>('textarea');
  const loaded = !!focus;
  useEffect(() => {
    if (replying && loaded) input()?.focus({ preventScroll: true });
  }, [replying, loaded]);

  // Earlier notes arrive above the opened one. Keep it where it is; they are there to scroll up to.
  const above = useRef(0);
  useLayoutEffect(() => {
    const b = body.current;
    const f = focusRef.current;
    if (!b || !f) return;
    const by = f.offsetTop - above.current;
    if (by && ancestors.length) b.scrollTop += by;
    above.current = f.offsetTop;
  }, [ancestors, focus]);

  // The notes above can also grow once their pictures and names are in.
  useEffect(() => {
    const f = focusRef.current;
    const first = f?.previousElementSibling;
    if (!f || !first) return;
    const o = new ResizeObserver(() => {
      const by = f.offsetTop - above.current;
      above.current = f.offsetTop;
      if (by && body.current) body.current.scrollTop += by;
    });
    o.observe(first);
    return () => o.disconnect();
  }, [ancestors.length, loaded]);

  // My reply springs out of the input and settles as a bubble.
  const known = useRef<Set<string>>(undefined);
  const sentFrom = useRef<DOMRect>(undefined);
  useLayoutEffect(() => {
    const before = known.current;
    known.current = new Set(replies.map((r) => r.event.id));
    const mine = before && sentFrom.current && replies.find((r) => r.event.pubkey === me && !before.has(r.event.id));
    if (!mine) return;
    const from = sentFrom.current!;
    sentFrom.current = undefined;
    const row = body.current?.querySelector<HTMLElement>(`[data-note="${mine.event.id}"]`);
    if (!row) return;
    const b = body.current!;
    const r = row.getBoundingClientRect();
    const v = b.getBoundingClientRect();
    if (r.bottom > v.bottom - 12) b.scrollTop += r.bottom - v.bottom + 24;
    else if (r.top < v.top) b.scrollTop -= v.top - r.top + 24;
    const bubble = row.querySelector<HTMLElement>('[data-part="bubble"]')!;
    void flip(bubble, from, { spring: 'bouncy', scale: false });
    const face = row.querySelector<HTMLElement>('[data-part="avatar"]');
    if (face) void move(face).set({ scale: 0.2, opacity: 0 }).to({ scale: 1, opacity: 1 }, { spring: 'bouncy', delay: 90 });
    // Its neighbours feel it land.
    const next = row.previousElementSibling as HTMLElement | null;
    if (next && !calm()) setTimeout(() => void move(next).kick({ y: -70 }), 140);
  }, [replies, me]);

  const choose = useCallback((note: NostrEvent, from: HTMLElement) => {
    setTarget(note);
    haptic();
    foot.current?.querySelector('textarea')?.focus({ preventScroll: true });
    const rect = from.getBoundingClientRect();
    requestAnimationFrame(() => {
      const chip = foot.current?.querySelector<HTMLElement>('[data-chip]');
      if (chip) void flip(chip, rect, { spring: 'bouncy', scale: false });
      // The footer just grew; keep the note being answered in view above it.
      body.current?.querySelector(`[data-note="${note.id}"]`)?.scrollIntoView({ block: 'nearest', behavior: calm() ? 'instant' : 'smooth' });
    });
  }, []);
  // Not again for every letter typed below them.
  const answers = useMemo(() => replies.slice(0, limit).map((r) => <ReplyItem key={r.event.id} note={r.event} depth={r.depth} chosen={target?.id === r.event.id} onReply={choose} />), [replies, limit, target?.id, choose]);
  const send = () => {
    if (!to || !me) return;
    const content = mentions.encode(text);
    sentFrom.current = input()?.getBoundingClientRect();
    haptic();
    const old = { text, target };
    setText('');
    setTarget(undefined);
    // Until it is signed, the draft is the only copy.
    latest.current.sending = true;
    const safe = drafts.save(me, key, { text: old.text, named, ...(old.target ? { to: old.target.id } : {}) }).catch(() => undefined);
    signing(client.actions.post({ content, replyTo: to }))
      .then(
        () => safe.then(() => drafts.clear(me, key)).catch(() => undefined),
        (e: unknown) => {
          // Back into the box, nothing lost, unless something new is being written there.
          if (!latest.current.text) {
            setText(old.text);
            setTarget(old.target);
          }
          toastError(e);
        },
      )
      .finally(() => (latest.current.sending = false));
  };

  if (focus?.kind === Kind.Article) return <Redirect to={links.article({ pubkey: focus.pubkey, identifier: tagValue(focus, 'd') ?? '' })} />;
  const content = focus && parseContent(focus);
  const long = (content?.text.length ?? 0) > 260;
  return (
    <Screen
      title={mode === 'deck' ? 'Replies' : 'Note'}
      bodyRef={body}
      action={focus && <IconButton icon="more" label="More" className={css['menu']} onClick={() => nav.present(<NoteMenu note={focus} />, 'Note options')} />}
      footer={
        focus &&
        me && (
          <div ref={foot} className={css['foot']}>
            {mentions.strip}
            {target && target.id !== focus.id && (
              <div className={css['chip']} data-chip="">
                <span>
                  To <b>{name}</b>
                </span>
                <span className={css['chipText']}>{parseContent(target).text}</span>
                <IconButton icon="close" size={18} label={`Reply to the note instead of ${name}`} onClick={() => setTarget(undefined)} />
              </div>
            )}
            <InputBar value={text} onChange={setText} onSend={send} label="Your reply" placeholder={`Reply to ${name}`} sendLabel="Send reply" />
          </div>
        )
      }
    >
      {!focus && status === 'loading' && <Spinner />}
      {status === 'missing' && (
        <EmptyState pose="search" title="Note not found">
          It may have been deleted, or its server is not answering.
        </EmptyState>
      )}
      {focus && content && (
        <>
          <div className={css['above']}>
            {ancestors.map((e) => (
              <ReplyItem key={e.id} note={e} chosen={target?.id === e.id} onReply={choose} />
            ))}
          </div>
          <article ref={focusRef} className={css['focus']} data-note={focus.id} data-hero="note" data-nudge="">
            <div className={css['who']}>
              <Link to={links.profile(focus.pubkey)} aria-label="Open profile" tabIndex={-1}>
                <Avatar pubkey={focus.pubkey} size={mode === 'deck' ? 54 : 46} />
              </Link>
              <FocusName note={focus} />
            </div>
            <Sensitive id={focus.id} content={content}>
              {content.tokens.length + content.topics.length > 0 && (
                <div className={css['words']} data-part="text" data-long={long ? '' : undefined}>
                  <RichText content={content} chips={!long} />
                </div>
              )}
              <PollBox note={focus} />
              <Quotes content={content} />
              {content.media.length > 0 && (
                <div className={css['media']}>
                  <MediaGrid media={content.media} />
                </div>
              )}
            </Sensitive>
            <div className={css['tools']}>
              <ReactionLine note={focus} />
              <NoteActions note={focus} onReply={() => (setTarget(undefined), input()?.focus({ preventScroll: true }))} />
            </div>
          </article>
          <div className={css['below']}>
            {answers}
            {limit >= PART && replies.length > limit && (
              <Button look="soft" className={css['moreReplies']} onClick={() => setLimit((n) => n + PART)}>
                Show {Math.min(PART, replies.length - limit)} more replies
              </Button>
            )}
            {!replies.length && (status === 'loading' ? <Spinner /> : <p className={css['none']}>No replies yet</p>)}
          </div>
        </>
      )}
    </Screen>
  );
}

function FocusName({ note }: { note: NostrEvent }) {
  const { name } = useProfile(note.pubkey);
  return (
    <span className={css['names']}>
      <Link to={links.profile(note.pubkey)} className={css['focusName']} data-part="name">
        {name}
      </Link>
      <time className={css['time']} data-part="when" dateTime={new Date(note.created_at * 1000).toISOString()} title={longTime(note.created_at)}>
        <NoteTime note={note} />
      </time>
    </span>
  );
}
