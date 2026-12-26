import { useEffect } from 'react';
import { nav } from './navigation.ts';

/** For addresses that name something another screen shows. */
export function Redirect({ to }: { to: string }) {
  useEffect(() => nav.replace(to), [to]);
  return null;
}
