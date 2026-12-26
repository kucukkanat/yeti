/** What features may import from the shell. */
export { defineFeature, lazyScreen, type Feature, type Route, type Service } from './feature.ts';
export { useRoute } from './route-context.ts';
export { setBadge } from './badges.ts';
export type { TabId } from './nav.ts';
export { links, pathForEntity } from '../lib/links.ts';
export { useShortcuts } from './shortcuts.ts';
export { nav } from './navigation.ts';
export { Redirect } from './Redirect.tsx';
