import { createContext, useContext } from 'react';

export interface RouteInfo {
  path: string;
  params: Record<string, string>;
  query: URLSearchParams;
}
export const RouteContext = createContext<RouteInfo>({ path: '/', params: {}, query: new URLSearchParams() });

/** Parameters of the screen this is called in: useRoute<{ id: string }>().params.id */
export const useRoute = <P extends Record<string, string> = Record<string, string>>() => useContext(RouteContext) as Omit<RouteInfo, 'params'> & { params: P };
