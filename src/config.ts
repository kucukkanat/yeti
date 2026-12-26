export * from './config-static.ts';

const list = (value: string | undefined, fallback: string[]) =>
  value ? value.split(',').map((s) => s.trim()).filter(Boolean) : fallback;

/** Used for new accounts and as a fallback for people who publish no relay list. */
export const DEFAULT_RELAYS = list(import.meta.env.VITE_RELAYS, [
  'wss://relay.damus.io',
  'wss://nos.lol',
  'wss://relay.primal.net',
]);

/** Extra relays that are good at profiles, contact lists and relay lists. */
export const INDEXER_RELAYS = list(import.meta.env.VITE_INDEXERS, ['wss://purplepag.es']);

/** Only true in mock mode: permits ws://localhost relays and http://localhost media. */
export const ALLOW_LOCAL = import.meta.env.VITE_ALLOW_LOCAL === '1';

/** Where new accounts upload media until they publish a kind 10063 list. */
export const DEFAULT_MEDIA_SERVERS = list(import.meta.env.VITE_MEDIA_SERVERS, ['https://blossom.primal.net']);

/** Relays that answer full-text questions (NIP-50). Without them, search covers what is on the device. */
export const SEARCH_RELAYS = list(import.meta.env.VITE_SEARCH_RELAYS, ['wss://search.nos.today', 'wss://relay.ditto.pub']);
