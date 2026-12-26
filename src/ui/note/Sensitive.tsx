import type { ReactNode } from 'react';
import { createStore, useStorePart } from '../../lib/store.ts';
import type { ParsedContent } from '../../nostr/content.ts';
import { Pressable } from '../controls.tsx';
import css from './note.module.css';

/** What the reader chose to see, for as long as the app is open. */
const shown = createStore<ReadonlySet<string>>(new Set());

/** True while a note whose author asks for care (NIP-36) is still covered. */
export function useCovered(id: string, content: ParsedContent): boolean {
  const seen = useStorePart(shown, (all) => all.has(id));
  return content.warning !== undefined && !seen;
}

/** Stands in for text and pictures of such a note until someone chooses to look. Nothing in it loads before that. */
export function Sensitive({ id, content, children }: { id: string; content: ParsedContent; children: ReactNode }) {
  if (!useCovered(id, content)) return children;
  return (
    <span className={css['cover']} data-cover="">
      <b>The author marked this as sensitive</b>
      {content.warning && <span dir="auto">{content.warning}</span>}
      <Pressable
        className={css['reveal']}
        onClick={(e) => {
          e.stopPropagation();
          shown.set((s) => new Set(s).add(id));
        }}
      >
        Show it
      </Pressable>
    </span>
  );
}
