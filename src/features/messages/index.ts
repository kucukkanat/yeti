import { defineFeature, lazyScreen } from '@/app/feature';

export default defineFeature({
  id: 'messages',
  tabs: { chats: lazyScreen(() => import('./ChatsScreen')) },
  routes: [
    { path: '/messages/new', screen: lazyScreen(() => import('./NewChatScreen')), presentation: 'sheet', tab: 'chats', label: 'New message' },
    { path: '/messages/requests', screen: lazyScreen(() => import('./RequestsScreen')), tab: 'chats', label: 'Message requests' },
    { path: '/messages/:id', screen: lazyScreen(() => import('./ChatScreen')), tab: 'chats', label: 'Conversation' },
  ],
  services: [{ load: () => import('./service') }],
});
