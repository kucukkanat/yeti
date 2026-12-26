/** The working name lives here and nowhere else. Safe to import from Vite config, the service worker and the app. */
export const APP_NAME = 'Yeti';
export const APP_DESCRIPTION = 'Short notes from people you choose to follow.';
/** Prefix for everything we store: IndexedDB, localStorage and Cache Storage. The site's origin is shared with other pages. Never change it after release: it would orphan people's accounts. */
export const STORAGE_PREFIX = 'yeti';
