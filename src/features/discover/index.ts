import { defineFeature, lazyScreen } from '@/app/feature';

export default defineFeature({
  id: 'discover',
  tabs: { find: lazyScreen(() => import('./DiscoverScreen')) },
  routes: [
    { path: '/search', screen: lazyScreen(() => import('./SearchScreen')), tab: 'find', label: 'Search' },
    { path: '/t/:tag', screen: lazyScreen(() => import('./TopicScreen')), tab: 'find', label: 'Topic' },
    { path: '/pack/:id', screen: lazyScreen(() => import('./PackScreen')), tab: 'find', label: 'Follow pack' },
  ],
});
