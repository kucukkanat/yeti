import { ALLOW_LOCAL, DEFAULT_RELAYS, INDEXER_RELAYS, STORAGE_PREFIX } from '../config.ts';
import { NostrClient } from './client.ts';

/** The app's single client. Tests build their own NostrClient. */
export const client = new NostrClient({
  relays: DEFAULT_RELAYS,
  indexers: INDEXER_RELAYS,
  allowLocal: ALLOW_LOCAL,
  storage: STORAGE_PREFIX,
});
