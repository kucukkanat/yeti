import { createStore } from '@/lib/store';
import { client, Kind, loadPacks, rankPacks, vetPacks, type NostrClient, type Pack } from '@/nostr';

export type { Pack } from '@/nostr';

export interface Starters {
  packs: Pack[];
  ready: boolean;
}
/** Longest wait for the closer look. After that the ranking by title has to do. */
const PATIENCE = 2500;

/** Groups for someone who follows nobody yet. */
export class StarterPacks {
  readonly state = createStore<Starters>({ packs: [], ready: false });
  private running = false;
  constructor(private readonly c: NostrClient) {}

  /** Starts on the welcome screen, so that the groups are there when they are asked for. Safe to call again. */
  prepare() {
    const { packs, ready } = this.state.get();
    if (this.running || (ready && packs.length)) return;
    this.running = true;
    void this.run()
      .catch(() => this.state.set((s) => ({ ...s, ready: true })))
      .finally(() => (this.running = false));
  }
  private async run() {
    await loadPacks(this.c);
    const ranked = rankPacks(this.c.store.query({ kinds: [Kind.FollowPack] }), { isMuted: this.c.actions.isMuted, limit: 14 });
    const late = new Promise<null>((r) => setTimeout(() => r(null), PATIENCE));
    const vetted = await Promise.race([vetPacks(this.c, ranked), late]);
    // Offline or a strange network: better the unchecked ones than none.
    this.state.set({ packs: (vetted?.length ? vetted : ranked).slice(0, 10), ready: true });
  }
}
export const starters = new StarterPacks(client);
