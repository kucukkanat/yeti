import { useSyncExternalStore } from 'react';

/** Room for the menu, the feed and an open screen side by side. Keep in step with the media queries in base.css. */
const QUERY = '(min-width: 1000px)';
const subscribe = (cb: () => void) => {
  const m = matchMedia(QUERY);
  m.addEventListener('change', cb);
  return () => m.removeEventListener('change', cb);
};
export const useWide = () => useSyncExternalStore(subscribe, () => matchMedia(QUERY).matches);
