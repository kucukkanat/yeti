import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { client, Kind, nprofile, npub, parseProfile, useContacts, type Profile } from '@/nostr';
import { Avatar, move, Pressable } from '@/ui';
import css from './compose.module.css';
import { encodeMentions, findPeople, insertMention, mentionAt, type Named } from './mentions';

/** Suggestions while typing a name after "@". Works on any controlled text field. */
export function useMentions(text: string, setText: (t: string) => void, field: () => HTMLTextAreaElement | null, initial: Named = {}) {
  const contacts = useContacts();
  const [named, setNamed] = useState<Named>(initial);
  const [at, setAt] = useState<{ start: number; query: string } | null>(null);
  const caret = useRef<number>(undefined);

  useEffect(() => {
    // Selection changes cover typing, tapping elsewhere and arrow keys.
    const check = () => {
      const f = field();
      if (!f || document.activeElement !== f) return;
      const next = mentionAt(f.value, f.selectionStart);
      setAt((old) => (old?.start === next?.start && old?.query === next?.query ? old : next));
    };
    document.addEventListener('selectionchange', check);
    document.addEventListener('input', check);
    return () => {
      document.removeEventListener('selectionchange', check);
      document.removeEventListener('input', check);
    };
  });
  const open = !!at;
  useEffect(() => {
    // Names of people you follow, so the first letters already find them.
    if (open) contacts.slice(0, 400).forEach((p) => client.needPerson(p));
  }, [open, contacts]);
  useLayoutEffect(() => {
    if (caret.current === undefined) return;
    field()?.setSelectionRange(caret.current, caret.current);
    caret.current = undefined;
  });

  const found = useMemo(() => {
    if (!at) return [];
    const seen = new Set<string>();
    const people: Profile[] = [];
    const me = client.session.pubkey;
    for (const pubkey of [...contacts, ...client.store.query({ kinds: [Kind.Profile] }).map((e) => e.pubkey)]) {
      if (seen.has(pubkey) || pubkey === me || client.actions.isMuted(pubkey)) continue;
      seen.add(pubkey);
      people.push(parseProfile(pubkey, client.store.replaceable(Kind.Profile, pubkey)));
    }
    return findPeople(people, at.query);
  }, [at, contacts]);

  const pick = (p: Profile) => {
    if (!at) return;
    // Two people can share a name; the second gets a number so each keeps their own id.
    let label = p.name;
    for (let n = 2; named[label] && named[label] !== p.pubkey; n++) label = `${p.name} ${n}`;
    const r = insertMention(text, at, label);
    setNamed((n) => ({ ...n, [label]: p.pubkey }));
    caret.current = r.caret;
    setAt(null);
    setText(r.text);
  };
  const strip: ReactNode = found.length > 0 && <Strip people={found} onPick={pick} />;
  return { strip, named, setNamed, encode: (t: string) => encodeMentions(t, named, (p) => nprofile(p, (client.router.writeRelays(p) ?? []).slice(0, 1))) };
}

function Strip({ people, onPick }: { people: Profile[]; onPick(p: Profile): void }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    [...ref.current!.children].forEach((c, i) => void move(c as HTMLElement).set({ y: 30, opacity: 0 }).to({ y: 0, opacity: 1 }, { spring: 'bouncy', delay: i * 22 }));
  }, []);
  return (
    <div ref={ref} className={css['strip']} role="listbox" aria-label="People to mention" data-noswipe="">
      {people.map((p) => (
        // Keep focus in the text, so the keyboard stays up.
        <Pressable key={p.pubkey} role="option" aria-selected={false} className={css['person']} onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(p)}>
          <Avatar pubkey={p.pubkey} size={30} />
          <span>
            {p.name}
            {people.some((q) => q !== p && q.name === p.name) && <small>{npub(p.pubkey).slice(-4)}</small>}
          </span>
        </Pressable>
      ))}
    </div>
  );
}
