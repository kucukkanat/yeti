import { defineFeature, lazyScreen } from '@/app/feature';
import { links } from '@/lib/links';

/** What people keep and read at length: saved notes, lists of people with their own feed, articles. */
export default defineFeature({
  id: 'library',
  routes: [
    { path: links.saved, screen: lazyScreen(() => import('./SavedScreen')), tab: 'me', label: 'Saved' },
    { path: links.lists, screen: lazyScreen(() => import('./ListsScreen')), tab: 'me', label: 'Lists' },
    { path: '/lists/:id', screen: lazyScreen(() => import('./ListScreen')), tab: 'me', label: 'List' },
    { path: links.articles, screen: lazyScreen(() => import('./ArticlesScreen').then((m) => ({ default: m.FriendsArticles }))), tab: 'find', label: 'Articles' },
    { path: '/p/:id/articles', screen: lazyScreen(() => import('./ArticlesScreen').then((m) => ({ default: m.PersonArticles }))), tab: 'find', label: 'Articles' },
    { path: '/a/:id', screen: lazyScreen(() => import('./ArticleScreen')), tab: 'find', label: 'Article' },
  ],
});
