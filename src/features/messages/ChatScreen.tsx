import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { links, nav, useRoute } from '@/app';
import { client, parseEntity, uploadBlob, useContacts, useIsMuted, useListsReady, useMe, useProfile } from '@/nostr';
import { ActionSheet, Button, EmptyState, haptic, Icon, IconButton, InputBar, Link, move, play, Screen, scrollToTop, toast, toastError, useScreen, type SheetAction } from '@/ui';
import { Bubble } from './Bubble';
import { encryptFile, pickAnything, readyToSend, type Outgoing } from './files';
import { useConversation, useInbox, useReach } from './hooks';
import css from './messages.module.css';
import { FILE, isRequest, keyFor, type Message } from './model';
import { Faces, Names } from './parts';
import { momentLabel, startsMoment } from './text';

const PAGE = 50;

export default function ChatScreen() {
  const { id } = useRoute<{ id: string }>().params;
  const me = useMe();
  const key = useMemo(() => {
    const people = id.split(',').map(parseEntity);
    if (!me || people.length > 10 || people.some((e) => e?.type !== 'profile')) return null;
    return keyFor(people.flatMap((e) => (e?.type === 'profile' && e.pubkey !== me ? [e.pubkey] : []))) || me;
  }, [id, me]);
  if (!me)
    return (
      <Screen title="Conversation">
        <EmptyState pose="wave" title="Messages need an account" action={<Button onClick={() => nav.push(links.welcome)}>Join</Button>}>
          It takes a moment, and nobody asks for your email.
        </EmptyState>
      </Screen>
    );
  if (!key) return <Screen title="Conversation"><EmptyState pose="grump" title="This link is broken">Ask for a new one, or search for the person.</EmptyState></Screen>;
  return <Chat key={key} id={key} me={me} />;
}

function Chat({ id, me }: { id: string; me: string }) {
  const { inbox, state } = useInbox();
  const c = useConversation(id);
  const { active } = useScreen();
  const people = useMemo(() => id.split(','), [id]);
  const { name } = useProfile(people[0]!);
  const title = id === me ? 'Notes to self' : people.length > 1 ? `${name} and ${people.length - 1} more` : name;
  const contacts = useContacts();
  const listsReady = useListsReady();
  const muted = useIsMuted(people[0]!) && people.length === 1;
  const request = !!c?.messages.length && listsReady && isRequest(c, me, (p) => contacts.includes(p));
  const messages = useMemo(() => (c?.messages ?? []).filter((m) => people.length === 1 || !client.actions.isMuted(m.from)), [c?.messages, people]);

  const [limit, setLimit] = useState(PAGE);
  const more = messages.length > limit;

  // Messages that were here when the screen opened do not animate in.
  const [old] = useState(() => new Set(messages.map((m) => m.id)));
  const [opened] = useState(() => Date.now() / 1000);
  useEffect(() => {
    // The rest of the history can still arrive while the inbox is catching up.
    for (const m of messages) if (m.at < opened - 30) old.add(m.id);
  }, [messages, old, opened]);

  const scroller = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const [behind, setBehind] = useState(0);
  const lastId = messages.at(-1)?.id;
  const anchor = useRef<{ id: string; below: number } | null>(null);

  /** The list is anchored at its end. When reading further up, make room below without moving what is on screen. */
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const node = (x: string) => el.querySelector<HTMLElement>(`[data-message="${x}"]`);
    const below = (n: HTMLElement) => n.parentElement!.offsetHeight - n.offsetTop - n.offsetHeight;
    const a = anchor.current;
    const was = a && node(a.id);
    if (a && was && lastId !== a.id && !atEnd.current) {
      el.scrollTop -= below(was) - a.below;
      const at = messages.findIndex((m) => m.id === a.id);
      const added = messages.slice(at + 1).filter((m) => m.from !== me).length;
      if (added) setBehind((n) => n + added);
    }
    const last = lastId && node(lastId);
    anchor.current = last ? { id: lastId, below: below(last) } : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastId]);

  const markRead = useCallback(() => {
    if (atEnd.current && document.visibilityState === 'visible') inbox?.markRead(id);
  }, [inbox, id]);
  useEffect(() => {
    if (!active) return;
    markRead();
    document.addEventListener('visibilitychange', markRead);
    return () => document.removeEventListener('visibilitychange', markRead);
  }, [active, lastId, markRead]);

  const onScroll = () => {
    const el = scroller.current!;
    const end = el.scrollTop > -48;
    if (end !== atEnd.current) {
      atEnd.current = end;
      if (end) {
        setBehind(0);
        markRead();
      }
    }
    if (more && el.scrollHeight + el.scrollTop - el.clientHeight < 700) setLimit((n) => n + PAGE);
  };
  const toEnd = () => scrollToTop(scroller.current);

  const [text, setText] = useDraft(id);
  const [file, setFile] = useState<Outgoing | null>(null);
  /** Null when nothing is being uploaded, otherwise how much is. */
  const [share, setShare] = useState<number | null>(null);
  const upload = useRef<AbortController>(undefined);
  useEffect(() => () => upload.current?.abort(), []);
  useEffect(() => () => void (file?.preview && URL.revokeObjectURL(file.preview)), [file]);
  const attach = async () => {
    const picked = await pickAnything();
    if (!picked) return;
    try {
      setFile(await readyToSend(picked));
    } catch (e) {
      toastError(e);
    }
  };
  const send = async () => {
    if (!inbox || share !== null) return;
    if (file) {
      const stop = (upload.current = new AbortController());
      setShare(0);
      try {
        const { blob, tags } = await encryptFile(file);
        const { url } = await uploadBlob(client, blob, { signal: stop.signal, onprogress: setShare });
        if (stop.signal.aborted) return;
        await inbox.sendFile(id, url, tags);
        setFile(null);
      } catch (e) {
        // The file stays attached, to try again or take off.
        if ((e as Error).name !== 'AbortError') toastError(e);
        return;
      } finally {
        setShare(null);
      }
    }
    const value = text;
    if (!value.trim()) return;
    setText('');
    atEnd.current = true;
    if (scroller.current) scroller.current.scrollTop = 0;
    haptic();
    inbox.send(id, value).catch((e: unknown) => {
      setText(value);
      toastError(e);
    });
  };
  const onRetry = useCallback((m: Message) => inbox?.retry(id, m.id), [inbox, id]);
  const onHold = useCallback(
    (m: Message) => {
      haptic();
      const actions: SheetAction[] = [];
      if (m.state === 'failed') actions.push({ label: 'Try again', icon: 'send', run: () => inbox?.retry(id, m.id) });
      if (m.content && m.kind !== FILE) actions.push({ label: 'Copy text', icon: 'copy', now: true, run: () => void navigator.clipboard.writeText(m.content).then(() => toast('Copied.'), () => toast('Copying is not allowed here.')) });
      if (m.state === 'failed') actions.push({ label: 'Delete', icon: 'trash', danger: true, run: () => inbox?.discard(id, m.id) });
      if (actions.length) nav.present(<ActionSheet title="Message" actions={actions} />, 'Message options');
    },
    [inbox, id],
  );

  const remove = () => {
    nav.back();
    toast('Conversation deleted.');
    // The screen slides away whole, then the row in the list closes.
    setTimeout(() => inbox?.clear(id), 450);
  };
  const mute = (on: boolean, leave = false) => {
    if (leave) nav.back();
    client.actions.setMuted(people[0]!, on).then(() => toast(on ? `${name} is muted.` : `${name} is no longer muted.`, on ? { action: { label: 'Undo', run: () => void client.actions.setMuted(people[0]!, false).catch(toastError) } } : {}), toastError).then(() => on && client.actions.isMuted(people[0]!) && play({ id: 'mute' }));
  };
  const options = () => {
    const single = people.length === 1 && id !== me;
    nav.present(
      <ActionSheet
        title={title}
        actions={[
          ...people.filter((p) => p !== me).map((p): SheetAction => ({ label: single ? 'View profile' : `View ${profileName(p)}`, icon: 'person', run: () => nav.push(links.profile(p)) })),
          ...(single ? [{ label: muted ? 'Unmute' : 'Mute', detail: muted ? 'Show their notes and messages again' : 'Hide their notes and messages', icon: 'mute' as const, run: () => mute(!muted) }] : []),
          ...(messages.length ? [{ label: 'Delete conversation', detail: 'Only from this device', icon: 'trash' as const, danger: true, run: remove }] : []),
        ]}
      />,
      'Conversation options',
    );
  };

  const { reach, check } = useReach(people);
  const footer = request ? (
    <div className={css['decide']}>
      <p>You do not follow {people.length > 1 ? 'anyone who wrote here' : name}. They cannot see that you have read this.</p>
      <div>
        <Button onClick={() => inbox?.acceptRequest(id)}>Accept</Button>
        <Button look="soft" onClick={remove}>Delete</Button>
        {people.length === 1 && <Button look="danger" onClick={() => mute(true, true)}>Mute</Button>}
      </div>
    </div>
  ) : reach === 'no' ? (
    <div className={css['decide']}>
      <p>{people.length > 1 ? 'Nobody here can' : `${name} cannot`} receive private messages yet. They need to turn them on in their app first.</p>
      <div><Button look="soft" onClick={check}>Check again</Button></div>
    </div>
  ) : (
    <div>
      {file && (
        <div className={css['attached']}>
          {file.preview && file.kind === 'image' ? <img src={file.preview} alt="" /> : <Icon name={file.kind === 'video' ? 'play' : 'article'} />}
          <span>{share === null ? file.name : `Sending, ${Math.round(share * 100)}%`}</span>
          <IconButton icon="close" size={18} label={share === null ? 'Remove file' : 'Stop sending'} onClick={() => (share === null ? setFile(null) : upload.current?.abort())} />
        </div>
      )}
      <InputBar
        value={text}
        onChange={setText}
        onSend={() => void send()}
        label="Message"
        ready={!!file && share === null}
        before={<IconButton icon="clip" label="Attach a file" disabled={!!file} style={{ alignSelf: 'center' }} onClick={() => void attach()} />}
      />
    </div>
  );

  const lastMine = messages.findLast((m) => m.from === me)?.id;
  // Not again for every letter typed below it.
  const lines = useMemo(
    () => {
      const shown = messages.slice(-limit);
      return shown.map((m, i) => {
        const before = shown[i - 1];
        const pause = startsMoment(m, before);
        const joined = !pause && before?.from === m.from;
        return [
          pause && <li key={`t${m.id}`} className={css['moment']}>{momentLabel(m.at)}</li>,
          <Bubble key={m.id} m={m} mine={m.from === me} author={people.length > 1 && m.from !== me && !joined} joined={joined} fresh={!old.has(m.id) && m.at > opened - 30} trusted={!request} receipt={m.id === lastMine && m.id === lastId && id !== me} onHold={onHold} onRetry={onRetry} />,
        ];
      });
    },
    [messages, limit, me, people, old, opened, request, lastMine, lastId, id, onHold, onRetry],
  );
  const heading = (
    <>
      <Faces people={people} size={32} />
      <span className={css['who']}><Names people={people} /></span>
    </>
  );
  return (
    <Screen
      title={title}
      scroll={false}
      footer={footer}
      titleNode={people.length === 1 && id !== me ? <Link to={links.profile(id)} className={css['heading']}>{heading}</Link> : <span className={css['heading']}>{heading}</span>}
      action={<IconButton icon="more" label="Conversation options" stroke={2.6} onClick={options} />}
    >
      <div className={css['stage']}>
        <div ref={scroller} className={css['scroller']} onScroll={onScroll} role="log" aria-label={`Messages with ${title}`} tabIndex={0}>
          <ol className={css['lines']}>
            {!more && messages.length > 0 && <li className={css['start']}>Messages are encrypted. Only the people in this conversation can read them.</li>}
            {lines}
          </ol>
          {state.loaded && !messages.length && (state.synced || id === me) && (
            <EmptyState pose={reach === 'no' ? 'shrug' : 'wave'} title={id === me ? 'Notes to self' : reach === 'no' ? 'Messages are off' : `Say hello to ${title}`}>
              {reach !== 'no' && (id === me ? 'Only you can read what you write here.' : 'Messages are encrypted. Only you and the other person can read them.')}
            </EmptyState>
          )}
        </div>
        {behind > 0 && <NewPill count={behind} onClick={toEnd} />}
      </div>
    </Screen>
  );
}
const profileName = (p: string) => {
  const e = client.store.replaceable(0, p);
  try {
    const x = JSON.parse(e?.content ?? '{}') as { display_name?: string; name?: string };
    return (x.display_name || x.name || 'profile').slice(0, 40);
  } catch {
    return 'profile';
  }
};

function NewPill({ count, onClick }: { count: number; onClick(): void }) {
  const el = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => void move(el.current!).set({ y: 40, scale: 0.7, opacity: 0 }).to({ y: 0, scale: 1, opacity: 1 }, { spring: 'bouncy' }), []);
  return (
    <div ref={el} className={css['pill']}>
      <Button onClick={onClick}>{count === 1 ? '1 new message' : `${count} new messages`}</Button>
    </div>
  );
}

/** Unfinished text survives leaving the conversation and closing the app. */
function useDraft(id: string): [string, (v: string) => void] {
  const { inbox } = useInbox();
  const [text, setText] = useState('');
  const latest = useRef({ text: '', touched: false });
  useEffect(() => {
    let live = true;
    void inbox?.draft(id).then((d) => {
      if (live && d && !latest.current.touched) setText((latest.current.text = d));
    });
    return () => {
      live = false;
    };
  }, [inbox, id]);
  useEffect(() => {
    if (!latest.current.touched) return;
    const t = setTimeout(() => void inbox?.saveDraft(id, text), 400);
    return () => clearTimeout(t);
  }, [inbox, id, text]);
  useEffect(() => {
    const keep = latest.current;
    const save = () => {
      if (keep.touched) void inbox?.saveDraft(id, keep.text);
    };
    addEventListener('pagehide', save);
    return () => {
      removeEventListener('pagehide', save);
      save();
    };
  }, [inbox, id]);
  const change = useCallback((v: string) => {
    latest.current.text = v;
    latest.current.touched = true;
    setText(v);
  }, []);
  return [text, change];
}
