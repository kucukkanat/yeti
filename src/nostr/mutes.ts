import { exclusive } from '../lib/locks.ts';
import type { NostrClient } from './client.ts';
import { sealedStorage } from './sealed-storage.ts';
import type { NostrEvent } from './types.ts';
import { isHex64, Kind } from './types.ts';

/** What a mute list (kind 10000) hides. */
export interface MuteRules {
  people: ReadonlySet<string>;
  topics: ReadonlySet<string>;
  /** Whole conversations, by their first note. */
  threads: ReadonlySet<string>;
  words: RegExp | null;
  /** Changes when any of the above does. */
  key: string;
}

/** How words and topics are compared. */
export const fold = (s: string) => s.normalize('NFKC').toLowerCase();
/** A letter or digit from a script that puts spaces between words. In the others a word can start anywhere. */
const SPACED = String.raw`[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Arabic}\p{Script=Hebrew}\p{N}]`;
const spaced = new RegExp(`^${SPACED}$`, 'u');

/** "casino" also covers "casinos", but not "art" in "start", and words of three letters or fewer only match whole. */
function pattern(word: string): string {
  const letters = [...word];
  const before = spaced.test(letters[0]!) ? `(?<!${SPACED})` : '';
  const after = letters.length <= 3 && spaced.test(letters.at(-1)!) ? `(?!${SPACED})` : '';
  return before + word.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&') + after;
}

export function muteRules(tags: string[][]): MuteRules {
  const of = (name: string) => [...new Set(tags.flatMap((t) => (t[0] === name && t[1]?.trim() ? [t[1].trim()] : [])))].sort();
  const people = of('p').filter(isHex64);
  const threads = of('e').filter(isHex64);
  const topics = of('t').map((t) => fold(t).replace(/^#/, ''));
  const words = of('word').map(fold);
  return {
    people: new Set(people),
    topics: new Set(topics),
    threads: new Set(threads),
    words: words.length ? new RegExp(words.map(pattern).join('|'), 'u') : null,
    key: JSON.stringify([people, topics, threads, words]),
  };
}

/** Whether a note is to be hidden for what it says or belongs to. Who wrote it is a separate question. */
export function mutedContent(e: Pick<NostrEvent, 'id' | 'kind' | 'content' | 'tags'>, r: MuteRules): boolean {
  // Reposts carry a whole note as text; that note is judged by itself.
  if (e.kind === Kind.Repost || e.kind === Kind.GenericRepost) return false;
  if (r.topics.size && e.tags.some((t) => t[0] === 't' && r.topics.has(fold(t[1] ?? '')))) return true;
  if (r.threads.size && (r.threads.has(e.id) || e.tags.some((t) => t[0] === 'e' && t[3] !== 'mention' && r.threads.has(t[1] ?? '')))) return true;
  return !!r.words && r.words.test(fold(e.content.slice(0, 40000)));
}

interface Opened {
  /** Which encrypted text this came from. */
  mark: string;
  tags: string[][];
  done: boolean;
  tries: number;
  at: number;
}
const KEY = 'mutes:private';
const TRIES = 3;
/** How long a "no" from a signer counts. */
const REFUSED_MS = 7 * 86400000;
/** The end of the text is a checksum or a random value, so it is different for every version. */
const markOf = (content: string) => `${content.length}:${content.slice(-60)}`;

function readTags(text: string | null | undefined): string[][] | null {
  try {
    const v: unknown = JSON.parse(text ?? 'null');
    return Array.isArray(v) ? v.filter((t): t is string[] => Array.isArray(t) && t.every((x) => typeof x === 'string')) : null;
  } catch {
    return null;
  }
}

/**
 * The encrypted part of the mute list, which other apps write. It is opened once per version, because a signer may
 * ask its owner each time, and kept only in encrypted storage. It is never changed from here.
 */
export class PrivateMutes {
  tags: string[][] = [];
  private current = '';

  constructor(
    private readonly client: NostrClient,
    private readonly onchange: () => void,
  ) {}

  /** Call with every version of the list; versions with the same encrypted part cost nothing. */
  follow(me: string | null, content: string) {
    const key = me ? `${me} ${markOf(content)}` : '';
    if (key === this.current) return;
    const same = !!me && this.current.startsWith(me);
    this.current = key;
    if (!same || !content) this.tags = [];
    if (me && content) void this.open(me, content, key).catch(() => undefined);
  }

  private async open(me: string, content: string, key: string) {
    const mark = markOf(content);
    const read = async () => (await sealedStorage.list<Opened>(me, KEY).catch(() => []))[0]?.value;
    const apply = (o: Opened | undefined) => {
      if (this.current !== key || !o) return;
      this.tags = o.tags;
      this.onchange();
    };
    const settled = (o: Opened | undefined) => o?.mark === mark && (o.done || (o.tries >= TRIES && Date.now() - o.at < REFUSED_MS));
    const saved = await read();
    // Until the new version is open, the last one known is better than showing everyone.
    apply(saved);
    if (settled(saved)) return;
    await exclusive(`${this.client.config.storage}:mutes:${me}`, async () => {
      const old = await read();
      if (settled(old)) return apply(old);
      if (this.current !== key) return;
      const signer = await this.client.session.signer();
      if (signer.pubkey !== me) return;
      const signedIn = () => this.client.session.state.get().accounts.some((a) => a.pubkey === me);
      const save = async (o: Opened) => {
        if (signedIn()) await sealedStorage.put(me, KEY, o);
        // Signing out may have crossed with this.
        if (!signedIn()) await sealedStorage.remove(me, KEY);
        else apply(o);
      };
      const attempt: Opened = { mark, tags: old?.tags ?? [], done: false, tries: (old?.mark === mark && old.tries < TRIES ? old.tries : 0) + 1, at: Date.now() };
      // Counted first: a signer that never answers must not be asked at every start.
      await save(attempt);
      const text = /\?iv=/.test(content) ? await signer.decrypt04?.(me, content) : (await signer.decrypt44([{ peer: me, payload: content }]))[0];
      const tags = readTags(text);
      await save(tags ? { ...attempt, tags, done: true } : { ...attempt, tries: TRIES });
    });
  }
}
