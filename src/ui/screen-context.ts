import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';

/** What a screen knows about where it is shown. Provided by the shell. */
export interface ScreenInfo {
  /** On top and interactive right now. */
  active: boolean;
  presentation: 'tab' | 'push' | 'sheet';
  /** Go back, or dismiss a sheet. */
  close(): void;
  /** Registers a handler for a tap on the already selected tab. */
  onReselect(cb: () => void): () => void;
}
export const ScreenContext = createContext<ScreenInfo>({
  active: true,
  presentation: 'push',
  close: () => undefined,
  onReselect: () => () => undefined,
});
export const useScreen = () => useContext(ScreenContext);

/** Runs when the person taps the tab they are already on. Screen does this for its own scroller. */
export function useTabReselect(cb: () => void) {
  const { onReselect } = useScreen();
  const latest = useRef(cb);
  useEffect(() => {
    latest.current = cb;
  });
  useEffect(() => onReselect(() => latest.current()), [onReselect]);
}

/** Lets ui components open in-app paths without knowing the router. */
export const NavigateContext = createContext<(path: string) => void>(() => undefined);
export const useNavigate = () => useContext(NavigateContext);

/** Shows any element as a sheet that fits its content; nav.present for ui components. */
export const PresentContext = createContext<(node: ReactNode, label: string) => void>(() => undefined);
export const usePresent = () => useContext(PresentContext);
