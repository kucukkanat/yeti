import { useEffect, useRef, useState } from 'react';
import { links, nav, useRoute } from '@/app';
import { client, isAddressable, naddr, nevent, parseEntity, tagValue, uploadBlob, useEvent, useMe, useProfile } from '@/nostr';
import { Avatar, Button, calm, drawn, haptic, IconButton, play, prepareClip, QuoteCard, Screen, Spinner, TextField, toast, toastError, useScreen } from '@/ui';
import css from './compose.module.css';
import { cheer, firstNote } from './Cheer';
import { draftKey, drafts, signing } from './drafts';
import { newPoll, PollEditor, pollProblem, type PollForm } from './PollEditor';
import { PictureCard, Pick, Ring } from './ComposeParts';
import { flyToFeed } from './fly';
import { Painter } from './Painter';
import { markMentions } from './mentions';
import { imetaTag, pickPictures, prepare, type Attachment } from './pictures';
import { expectLanding } from './place';
import { useMentions } from './useMentions';

const MOST = 4;

/** Pictures are not part of a draft on disk. They only survive a failed send. */
let kept: { key: string; pictures: Attachment[]; poll: PollForm | null; warning: string | null } | undefined;

export default function ComposeScreen() {
  const { query } = useRoute();
  const { close } = useScreen();
  const me = useMe();
  const replyRef = parseEntity(query.get('reply') ?? '');
  const quoteRef = parseEntity(query.get('quote') ?? '');
  const replyId = replyRef?.type === 'event' ? replyRef.id : undefined;
  const quoteId = quoteRef?.type === 'event' ? quoteRef.id : undefined;
  const replyTo = useEvent(replyId, replyRef?.type === 'event' ? replyRef.relays : undefined);
  const quote = useEvent(quoteId, quoteRef?.type === 'event' ? quoteRef.relays : undefined);
  const { name } = useProfile(replyTo?.pubkey ?? me ?? '');
  const key = draftKey({ reply: replyId, quote: quoteId });

  const [text, setText] = useState(query.get('text') ?? '');
  const [pictures, setPictures] = useState<Attachment[]>(() => (kept?.key === key ? kept.pictures : []));
  const [poll, setPoll] = useState<PollForm | null>(() => (kept?.key === key ? kept.poll : null));
  /** Null: not marked. Otherwise the reason, which may stay empty. */
  const [warning, setWarning] = useState<string | null>(() => (kept?.key === key ? kept.warning : null));
  const [progress, setProgress] = useState<number | null>(null);
  const [restored, setRestored] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const abort = useRef<AbortController>(undefined);
  const mentions = useMentions(text, setText, () => area.current);
  const { named, setNamed } = mentions;

  // Drafts: brought back when the sheet opens, saved while typing and when it closes.
  const latest = useRef({ text, named, done: false });
  useEffect(() => {
    latest.current.text = text;
    latest.current.named = named;
  });
  useEffect(() => {
    if (!me) return;
    let live = true;
    const state = latest.current;
    void drafts.load(me, key).then(
      (d) => {
        if (!live || !d?.text || state.text) return;
        setText(d.text);
        setNamed(d.named);
        setRestored(true);
        requestAnimationFrame(() => area.current?.setSelectionRange(d.text.length, d.text.length));
      },
      () => undefined,
    );
    const first = state.text;
    let saved = first;
    const save = () => {
      if (state.done || state.text === saved) return;
      saved = state.text;
      void (state.text.trim() ? drafts.save(me, key, { text: state.text, named: state.named }) : drafts.clear(me, key)).catch(() => undefined);
    };
    const timer = setInterval(save, 600);
    document.addEventListener('visibilitychange', save);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', save);
      if (!state.done && state.text.trim() && state.text !== first) toast('Draft saved');
      save();
    };
  }, [me, key, setNamed]);

  const attach = async () => {
    prepareClip('paint');
    const files = (await pickPictures()).slice(0, MOST - pictures.length);
    for (const f of files) {
      try {
        const a = await prepare(f);
        setPictures((p) => [...p, a]);
      } catch (e) {
        toastError(e);
      }
    }
  };
  useEffect(() => {
    kept = undefined;
    prepareClip('plane');
    return () => abort.current?.abort();
  }, []);

  const busy = progress !== null;
  const missing = (!!replyId && !replyTo) || (!!quoteId && !quote);
  const ready = !!me && !busy && !missing && (poll ? !!text.trim() && !pollProblem(poll) : !!text.trim() || pictures.length > 0 || !!quote);

  const post = async () => {
    if (!ready || !me) return;
    haptic('success');
    const imeta: string[][] = [];
    const urls: string[] = [];
    if (pictures.length) {
      abort.current = new AbortController();
      setProgress(0);
      try {
        for (const [i, p] of pictures.entries()) {
          const up = await uploadBlob(client, p.blob, { signal: abort.current.signal, onprogress: (s) => setProgress((i + s) / pictures.length) });
          urls.push(up.url);
          imeta.push(imetaTag(up.url, up.sha256, p));
        }
      } catch (e) {
        setProgress(null);
        if ((e as Error).name !== 'AbortError') toastError(e);
        return;
      }
    }
    const content = [mentions.encode(text).trim(), ...urls, ...(quote ? [`nostr:${isAddressable(quote.kind) ? naddr(quote.kind, quote.pubkey, tagValue(quote, 'd') ?? '', client.store.seenOn(quote.id)) : nevent(quote.id, client.store.seenOn(quote.id), quote.pubkey)}`] : [])].filter(Boolean).join('\n');
    latest.current.done = true;
    const back = { text, named };
    const { tab, stack } = nav.state.get();
    const toFeed = !replyTo && tab === 'home' && stack.length === 1;
    // After somebody's very first note he has something else to do.
    const plane = drawn('plane') && !calm() && client.store.query({ kinds: [1], authors: [me] }).length > 0;
    if (toFeed) flyToFeed(paper.current, text, plane);
    close();
    // Until it is signed, the draft is the only copy.
    const safe = drafts.save(me, key, back).catch(() => undefined);
    try {
      const off = client.store.watch([{ kinds: [1, 1068], authors: [me] }], (c) => c.added.forEach((e) => toFeed && expectLanding(e)));
      await signing(client.actions.post({ content, imeta, ...(warning === null ? {} : { warning }), ...(poll ? { poll: { options: poll.options.map((o) => o.trim()).filter(Boolean), multiple: poll.multiple, endsAt: Math.floor(Date.now() / 1000) + poll.days * 86400 } } : {}), ...(replyTo ? { replyTo } : {}), ...(quote ? { quote } : {}) })).finally(off);
      await safe;
      void drafts.clear(me, key).catch(() => undefined);
      const first = !replyTo && (await firstNote(client, me).catch(() => false));
      if (first && toFeed) cheer();
      if (first) toast('Your first note is out', { ms: 3600 });
      else if (!toFeed) toast(replyTo ? 'Reply sent' : 'Posted');
      if (!first && plane) void play({ id: 'plane' });
    } catch (e) {
      // Signing was refused or failed: nothing left this device. Keep the words and offer them again.
      await safe;
      toastError(e);
      void play({ id: 'crash' });
      kept = { key, pictures, poll, warning };
      nav.push(links.compose({ ...(replyTo ? { reply: replyTo } : {}), ...(quote ? { quote } : {}) }));
    }
  };

  const count = [...text].length;
  return (
    <Screen
      title={replyId ? 'Reply' : quoteId ? 'Quote' : ''}
      scroll={false}
      action={
        <Button disabled={!ready} onClick={() => void post()}>
          {busy ? `${Math.round(progress * 100)}%` : 'Post'}
        </Button>
      }
      footer={
        <div className={css['foot']}>
          {mentions.strip}
          <div className={css['bar']}>
            <IconButton icon="image" label="Add pictures" disabled={busy || pictures.length >= MOST} onClick={() => void attach()} />
            <Pick
              label="Mention someone"
              sign="@"
              onPick={() => {
                const f = area.current!;
                const at = f.selectionStart;
                const put = at && !/\s$/.test(text.slice(0, at)) ? ' @' : '@';
                f.focus();
                f.setRangeText(put, at, f.selectionEnd, 'end');
                f.dispatchEvent(new Event('input', { bubbles: true }));
              }}
            />
            {!replyId && !quoteId && <IconButton icon="poll" label={poll ? 'Remove the poll' : 'Add a poll'} aria-pressed={!!poll} className={poll ? css['on'] : undefined} disabled={busy} onClick={() => setPoll(poll ? null : newPoll())} />}
            <IconButton icon="alert" label={warning === null ? 'Mark as sensitive' : 'Not sensitive'} aria-pressed={warning !== null} className={warning === null ? undefined : css['on']} disabled={busy} onClick={() => setWarning(warning === null ? '' : null)} />
            {restored && (
              <Button
                look="plain"
                onClick={() => {
                  setText('');
                  setNamed({});
                  setRestored(false);
                  area.current?.focus();
                }}
              >
                Start over
              </Button>
            )}
            <Ring count={count} />
          </div>
        </div>
      }
    >
      <div className={css['page']}>
        {replyId && (
          <div className={css['context']}>
            {replyTo ? <QuoteCard note={replyTo} link={false} /> : <Spinner />}
            <span className={css['to']}>Your reply to {name}</span>
          </div>
        )}
        <div ref={paper} className={css['paper']} data-attached={pictures.length || quoteId || poll || warning !== null ? '' : undefined}>
          {me && <Avatar pubkey={me} size={40} />}
          <div className={css['write']}>
            <div className={css['mirror']} aria-hidden="true" data-size={count > 220 ? 'small' : undefined}>
              {markMentions(text, named).map((p, i) => (p.mark ? <mark key={i}>{p.text}</mark> : p.text))}
              {'\u200b'}
            </div>
            <textarea
              ref={area}
              data-autofocus=""
              data-size={count > 220 ? 'small' : undefined}
              aria-label="Note text"
              placeholder={poll ? 'Ask a question' : replyId ? 'Your reply' : quoteId ? 'Say something about it' : 'What is happening near you?'}
              value={text}
              readOnly={busy}
              onChange={(e) => {
                setText(e.target.value);
                setRestored(false);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void post();
              }}
            />
          </div>
        </div>
        {warning !== null && (
          <div className={css['extra']}>
            <TextField label="Covered until someone chooses to look" placeholder="Why? Optional" maxLength={80} value={warning} readOnly={busy} onChange={(e) => setWarning(e.target.value)} />
          </div>
        )}
        {poll && <PollEditor poll={poll} busy={busy} onChange={setPoll} />}
        {busy && drawn('paint') ? (
          <Painter pictures={pictures} progress={progress} />
        ) : pictures.length > 0 && (
          <div className={css['pictures']} data-noswipe="">
            {pictures.map((p) => (
              <PictureCard
                key={p.id}
                picture={p}
                busy={busy}
                onAlt={(alt) => setPictures((all) => all.map((x) => (x.id === p.id ? { ...x, alt } : x)))}
                onRemove={() => {
                  URL.revokeObjectURL(p.preview);
                  setPictures((all) => all.filter((x) => x.id !== p.id));
                }}
              />
            ))}
          </div>
        )}
        {quoteId && <div className={css['quote']}>{quote ? <QuoteCard note={quote} link={false} /> : <Spinner />}</div>}
      </div>
    </Screen>
  );
}
