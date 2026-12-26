import { createStore } from '../lib/store.ts';
import type { NostrClient } from './client.ts';
import { buildThread, threadRefs, type ThreadReply } from './threads.ts';
import type { NostrEvent } from './types.ts';
import { Kind } from './types.ts';

export interface ThreadState {
  /** The note that was opened. */
  focus?: NostrEvent;
  /** Notes above it, oldest first. Empty when the opened note starts the conversation. */
  ancestors: NostrEvent[];
  /** Everything below the focus, in reading order. */
  replies: ThreadReply[];
  status: 'loading' | 'ready' | 'missing';
}

/** One conversation, kept live while open. */
export class Thread {
  readonly state = createStore<ThreadState>({ ancestors: [], replies: [], status: 'loading' });
  private closers: (() => void)[] = [];
  private rootId?: string;
  private ready = false;

  constructor(
    private readonly client: NostrClient,
    readonly id: string,
    private readonly hints: string[] = [],
    private readonly author?: string,
  ) {
    this.derive();
  }

  start(): () => void {
    this.closers.push(this.client.watchEvent(this.id, () => this.begin()));
    this.closers.push(this.client.actions.muteVersion.subscribe(() => this.derive()));
    this.client.needEvent(this.id, this.hints, this.author);
    this.begin();
    const timer = setTimeout(() => {
      if (!this.client.store.has(this.id)) this.state.set((s) => ({ ...s, status: 'missing' }));
    }, 9000);
    this.closers.push(() => clearTimeout(timer));
    return () => {
      this.closers.forEach((c) => c());
      this.closers = [];
      this.rootId = undefined;
    };
  }

  private begin() {
    const focus = this.client.store.get(this.id);
    if (focus && !this.rootId) {
      const refs = threadRefs(focus);
      const root = refs.root?.id ?? this.id;
      this.rootId = root;
      if (root !== this.id) this.client.needEvent(root, refs.root?.relay ? [refs.root.relay] : [], refs.root?.author);
      // Some apps only name the note they answer, not the start of the conversation.
      const filter = { kinds: [Kind.Note], '#e': [...new Set([root, this.id])] };
      this.closers.push(this.client.watchEvent(root, () => this.derive()));
      this.closers.push(this.client.store.watch([filter], () => this.derive()));
      void this.client.loadCached(filter).then(() => this.derive());
      const rootAuthor = this.client.store.get(root)?.pubkey ?? refs.root?.author ?? focus.pubkey;
      this.closers.push(
        this.client.live([{ ...filter, limit: 500 }], {
          hints: [...(this.client.router.inbox(rootAuthor) ?? []).slice(0, 2), ...this.hints],
          onready: () => {
            this.ready = true;
            this.derive();
          },
        }),
      );
    }
    this.derive();
  }

  private derive() {
    const { store, actions } = this.client;
    const focus = store.get(this.id);
    if (!focus) {
      const mine = this.client.session.state.get().accounts.map((a) => a.pubkey);
      if (store.isDeleted(this.id, this.state.get().focus?.pubkey ?? this.author, (p) => mine.includes(p))) this.state.set({ ancestors: [], replies: [], status: 'missing' });
      return;
    }
    const rootId = threadRefs(focus).root?.id ?? this.id;
    const all = store.query({ kinds: [Kind.Note], '#e': [...new Set([rootId, this.id])] }).filter((e) => !actions.isHidden(e) || e.id === this.id);
    const ancestors: NostrEvent[] = [];
    const seen = new Set([this.id]);
    for (let up = threadRefs(focus).parent; up && !seen.has(up.id); ) {
      seen.add(up.id);
      const e = store.get(up.id);
      if (!e) {
        this.client.needEvent(up.id, up.relay ? [up.relay] : [], up.author);
        break;
      }
      ancestors.unshift(e);
      up = threadRefs(e).parent;
    }
    const tree = buildThread(rootId, all);
    let replies = tree;
    if (rootId !== this.id) {
      const i = tree.findIndex((r) => r.event.id === this.id);
      const base = tree[i]?.depth ?? 0;
      let j = i + 1;
      while (i >= 0 && j < tree.length && tree[j]!.depth > base) j++;
      replies = i < 0 ? [] : tree.slice(i + 1, j).map((r) => ({ ...r, depth: r.depth - base - 1 }));
    }
    this.state.set({ focus, ancestors, replies, status: this.ready || replies.length ? 'ready' : 'loading' });
  }
}
