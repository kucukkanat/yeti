import account from '../features/account/index.ts';
import discover from '../features/discover/index.ts';
import feed from '../features/feed/index.ts';
import library from '../features/library/index.ts';
import media from '../features/media/index.ts';
import messages from '../features/messages/index.ts';
import { links } from '../lib/links.ts';
import type { IconName } from '../ui/icons.ts';
import type { Feature, Route } from './feature.ts';
import type { NavConfig, TabId } from './nav.ts';

/** Fixed. Features add screens in their own index.ts, never here. */
export const features: Feature[] = [feed, account, messages, discover, library, media];

export const TABS: { id: TabId; label: string; icon: IconName; path: string }[] = [
  { id: 'home', label: 'Home', icon: 'home', path: links.home },
  { id: 'find', label: 'Discover', icon: 'search', path: links.discover },
  { id: 'chats', label: 'Messages', icon: 'chat', path: links.messages },
  { id: 'bell', label: 'Activity', icon: 'bell', path: links.activity },
  { id: 'me', label: 'You', icon: 'person', path: links.you },
];

interface Compiled {
  route: Route;
  test: RegExp;
  names: string[];
  /** Fixed segments win over parameters, so /messages/new is not a person called "new". */
  rank: number;
}
export function compile(routes: Route[]): Compiled[] {
  return routes
    .map((route) => {
      const names: string[] = [];
      const source = route.path.replace(/[.+*?^${}()|[\]\\]/g, '\\$&').replace(/:(\w+)/g, (_m, n: string) => {
        names.push(n);
        return '([^/]+)';
      });
      return { route, names, test: new RegExp(`^${source}/?$`), rank: names.length };
    })
    .sort((a, b) => a.rank - b.rank);
}
const table = compile(features.flatMap((f) => f.routes));

export interface Match {
  route: Route;
  params: Record<string, string>;
  query: URLSearchParams;
}
export function match(path: string, routes = table): Match | null {
  const [pathname = '', search = ''] = path.split('?');
  for (const c of routes) {
    const m = c.test.exec(pathname);
    if (!m) continue;
    try {
      return { route: c.route, params: Object.fromEntries(c.names.map((n, i) => [n, decodeURIComponent(m[i + 1]!)])), query: new URLSearchParams(search) };
    } catch {
      return null;
    }
  }
  return null;
}
export const tabScreen = (id: TabId) => features.map((f) => f.tabs?.[id]).find(Boolean);

export const navConfig: NavConfig = {
  tabPaths: Object.fromEntries(TABS.map((t) => [t.id, t.path])) as Record<TabId, string>,
  tabFor: (p) => match(p)?.route.tab ?? 'home',
  exists: (p) => match(p) !== null,
  isSheet: (p) => match(p)?.route.presentation === 'sheet',
};
