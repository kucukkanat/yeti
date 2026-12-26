import { useEffect, useRef, useState } from 'react';
import { Icon, MediaGrid, Pressable, toastError } from '@/ui';
import { fileName, openedFile, readFile, sentWhat, sizeLabel, type FileInfo } from './files';
import css from './messages.module.css';
import type { Message } from './model';

/** Pictures up to this size open by themselves, once they are in view. */
const SMALL = 12e6;

export function FileBody({ m, trusted }: { m: Message; trusted: boolean }) {
  // Read once: a message never changes, only what is known about its delivery does.
  const [f] = useState(() => readFile(m));
  if (!f) return <>{sentWhat(m)}. It cannot be opened here.</>;
  // Loading a stranger's file would tell them the message was opened.
  if (!trusted) return <span className={css['shared']}>{sentWhat(m)}. Accept to see it.</span>;
  return f.kind === 'file' ? <Download id={m.id} f={f} /> : <Show id={m.id} f={f} />;
}

function Show({ id, f }: { id: string; f: FileInfo }) {
  const [url, setUrl] = useState<string>();
  const [error, setError] = useState<string>();
  const [wanted, setWanted] = useState(false);
  const el = useRef<HTMLButtonElement>(null);
  const auto = f.kind === 'image' && (f.size ?? Infinity) <= SMALL;
  useEffect(() => {
    if (!auto || !el.current) return;
    const o = new IntersectionObserver(([x]) => x?.isIntersecting && setWanted(true), { rootMargin: '300px' });
    o.observe(el.current);
    return () => o.disconnect();
  }, [auto]);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    let made: string | undefined;
    openedFile(id, f).then(
      (b) => {
        if (live) setUrl((made = URL.createObjectURL(b)));
      },
      (e: unknown) => {
        if (!live) return;
        setError(e instanceof Error ? e.message : 'The file could not be opened.');
        setWanted(false);
      },
    );
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [wanted, id, f]);
  if (url)
    return (
      <span className={css['media']}>
        <MediaGrid media={[{ url, kind: f.kind === 'video' ? 'video' : 'image', mime: f.mime, ...(f.width && f.height ? { width: f.width, height: f.height } : {}), ...(f.blurhash ? { blurhash: f.blurhash } : {}) }]} />
      </span>
    );
  // The place is kept, so nothing moves when it opens.
  const ratio = f.width && f.height ? Math.min(2.4, Math.max(0.7, f.width / f.height)) : 4 / 3;
  return (
    <Pressable
      ref={el}
      className={css['media']}
      style={{ aspectRatio: ratio, display: 'grid', placeItems: 'center', padding: 12 }}
      disabled={wanted}
      onClick={() => {
        setError(undefined);
        setWanted(true);
      }}
    >
      {error ? `${error} Tap to try again.` : wanted ? 'Opening' : `Show ${f.kind === 'video' ? 'video' : 'picture'}${f.size ? `, ${sizeLabel(f.size)}` : ''}`}
    </Pressable>
  );
}

function Download({ id, f }: { id: string; f: FileInfo }) {
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const url = URL.createObjectURL(await openedFile(id, f));
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName(f.mime);
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Pressable className={css['file']} disabled={busy} onClick={() => void save()}>
      <Icon name="download" size={20} />
      {busy ? 'Opening' : `Save ${fileName(f.mime)}${f.size ? `, ${sizeLabel(f.size)}` : ''}`}
    </Pressable>
  );
}
