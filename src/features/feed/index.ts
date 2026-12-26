import { defineFeature, lazyScreen } from '@/app/feature';
import HomeScreen from './HomeScreen';

export default defineFeature({
  id: 'feed',
  // Home is part of the first download so the feed paints at once.
  tabs: { home: HomeScreen, bell: lazyScreen(() => import('./ActivityScreen')) },
  routes: [
    { path: '/n/:id', screen: lazyScreen(() => import('./ThreadScreen')), label: 'Note' },
    { path: '/n/:id/reactions', screen: lazyScreen(() => import('./ReactionsScreen')), label: 'Likes and reposts' },
    { path: '/compose', screen: lazyScreen(() => import('./ComposeScreen')), presentation: 'sheet', label: 'New note' },
  ],
  services: [{ load: () => import('./service') }],
});
