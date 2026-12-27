import { defineFeature, lazyScreen } from '@/app/feature';
import { links } from '@/lib/links';
import { paths } from './paths.ts';
import './platform.ts';

export default defineFeature({
  id: 'account',
  tabs: { me: lazyScreen(() => import('./YouScreen')) },
  routes: [
    { path: '/welcome', screen: lazyScreen(() => import('./WelcomeScreen')), label: 'Welcome' },
    { path: '/sign-in', screen: lazyScreen(() => import('./SignInScreen')), label: 'Sign in' },
    { path: paths.signerApp, screen: lazyScreen(() => import('./SignerAppScreen')), label: 'Signer app' },
    { path: paths.words, screen: lazyScreen(() => import('./WordsScreen')), label: 'Your words' },
    { path: paths.start, screen: lazyScreen(() => import('./StartScreen')), label: 'People to follow' },
    { path: paths.startName, screen: lazyScreen(() => import('./StartNameScreen')), label: 'Your name' },
    { path: '/p/:id', screen: lazyScreen(() => import('./ProfileScreen')), tab: 'find', label: 'Profile' },
    { path: '/p/:id/following', screen: lazyScreen(() => import('./PeopleScreens').then((m) => ({ default: m.FollowingScreen }))), tab: 'find', label: 'Following' },
    { path: '/p/:id/followers', screen: lazyScreen(() => import('./PeopleScreens').then((m) => ({ default: m.FollowersScreen }))), tab: 'find', label: 'Followers' },
    { path: links.muted, screen: lazyScreen(() => import('./MutedScreen')), tab: 'me', label: 'Muted' },
    { path: '/you/edit', screen: lazyScreen(() => import('./EditProfileScreen')), presentation: 'sheet', tab: 'me', label: 'Edit profile' },
    { path: '/you/backup', screen: lazyScreen(() => import('./BackupScreen')), tab: 'me', label: 'Backup' },
    { path: '/settings', screen: lazyScreen(() => import('./SettingsScreen')), tab: 'me', label: 'Settings' },
    { path: '/settings/connections', screen: lazyScreen(() => import('./ConnectionsScreen')), tab: 'me', label: 'Connections' },
    { path: paths.notifications, screen: lazyScreen(() => import('./NotificationsScreen')), tab: 'me', label: 'Notifications' },
    { path: paths.advanced, screen: lazyScreen(() => import('./AdvancedScreen')), tab: 'me', label: 'Advanced' },
    { path: paths.wardrobe, screen: lazyScreen(() => import('./WardrobeScreen')), tab: 'me', label: 'Your yeti' },
    { path: paths.install, screen: lazyScreen(() => import('./InstallScreen')), presentation: 'sheet', size: 'auto', tab: 'me', label: 'Add to Home Screen' },
  ],
  services: [{ load: () => import('./service') }],
});
