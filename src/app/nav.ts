import type { ReactNode } from 'react';
import { fromHref, href } from '../lib/base.ts';
import { createStore } from '../lib/store.ts';

export type TabId = 'home' | 'find' | 'chats' | 'bell' | 'me';
export interface Entry {
  key: string;
  path: string;
  /** Shown with present(): exists only in memory and has no address. */
  local?: boolean;
}
export interface NavState {
  tab: TabId;
  /** Screens above the tabs, bottom first. */
  stack: Entry[];
}
interface Saved extends NavState {
  v: 1;
  /** Position in history, so we know whether going back stays inside the app. */
  i: number;
  /** Position where nothing was open above the tabs. */
  r: number;
}
export interface NavConfig {
  tabPaths: Record<TabId, string>;
  /** Which tab sits underneath a deep link to this path. */
  tabFor(path: string): TabId;
  /** False for unknown addresses. */
  exists(path: string): boolean;
  /** True for addresses that open as a sheet. */
  isSheet?(path: string): boolean;
}

/**
 * Navigation state, mirrored into browser history. Every history entry stores the whole stack, so
 * reload, back, forward and deep links all restore the same screens.
 */
export class Nav {
  readonly state = createStore<NavState>({ tab: 'home', stack: [] });
  /** True while applying a change the browser animated by itself, such as the iOS edge swipe. */
  instant = false;
  /** Wide screens show the stack next to the tabs. What is opened from the tabs then takes the place of what was open. */
  beside = false;
  private fromTabs = false;
  private index = 0;
  private root = 0;
  private n = 0;
  /** What followed the # in the address the app was opened with. Whoever uses it empties it, once on screen: React may start a screen more than once. */
  fragment = '';
  private sheets = new Map<string, { node: ReactNode; label: string }>();
  private reselect = new Map<TabId, Set<() => void>>();
  private after: (() => void)[] = [];
  /** Going back is asynchronous. Anything opened meanwhile has to wait, or it would be what gets closed. */
  private leaving = false;
  /** When a finger that came from the edge of the screen was last seen. 0 for any other. */
  private edge = 0;

  private cfg: NavConfig = { tabPaths: { home: '/', find: '', chats: '', bell: '', me: '' }, tabFor: () => 'home', exists: () => false };

  /** Reads the address bar. Call once before the first render. */
  start(cfg: NavConfig) {
    this.cfg = cfg;
    // Taken out of the address bar and the history right away: a backup on paper opens the app with itself in here.
    this.fragment = location.hash.slice(1);
    const saved = history.state as Saved | null;
    if (saved?.v === 1) {
      this.index = saved.i;
      this.root = saved.r ?? Math.max(0, saved.i - saved.stack.length);
      // In-memory sheets cannot survive a reload.
      const stack = saved.stack.filter((e) => !e.local);
      this.state.set({ tab: saved.tab, stack });
      if (stack.length !== saved.stack.length) this.write('replace');
    } else {
      const path = fromHref(location.pathname) + location.search;
      const tab = this.tabAt(path);
      if (tab) {
        this.state.set({ tab, stack: [] });
        this.write('replace');
      } else {
        // Put the tab underneath first so that back leads into the app, not out of it.
        this.state.set({ tab: this.cfg.tabFor(path), stack: [] });
        this.write('replace');
        if (this.cfg.exists(path)) this.push(path);
      }
    }
    addEventListener('popstate', this.popped);
    // Before 18 Safari does not say that its own swipe from the edge already moved the screen.
    const touch = (e: TouchEvent) => {
      const x = e.touches[0]?.clientX ?? NaN;
      if ('standalone' in navigator) this.edge = x < 32 || x > innerWidth - 32 ? Infinity : 0;
    };
    const lift = () => {
      if (this.edge) this.edge = Date.now();
    };
    addEventListener('touchstart', touch, { passive: true });
    addEventListener('touchend', lift, { passive: true });
    addEventListener('touchcancel', lift, { passive: true });
    return () => {
      removeEventListener('popstate', this.popped);
      removeEventListener('touchstart', touch);
      removeEventListener('touchend', lift);
      removeEventListener('touchcancel', lift);
    };
  }

  private tabAt(path: string): TabId | undefined {
    const p = path.split('?')[0]!.replace(/(.)\/$/, '$1');
    return (Object.keys(this.cfg.tabPaths) as TabId[]).find((t) => this.cfg.tabPaths[t] === p);
  }
  private key = () => `${Date.now().toString(36)}${(++this.n).toString(36)}`;

  private popped = (e: PopStateEvent) => {
    const s = e.state as Saved | null;
    const own = this.leaving;
    this.leaving = false;
    if (s?.v !== 1) return;
    this.index = s.i;
    this.root = s.r;
    const alive = s.stack.filter((x) => !x.local || this.sheets.has(x.key));
    this.instant = (e as PopStateEvent & { hasUAVisualTransition?: boolean }).hasUAVisualTransition ?? (!own && Date.now() - this.edge < 1500);
    const keys = new Set(alive.map((x) => x.key));
    this.state.set({ tab: s.tab, stack: alive });
    for (const k of this.sheets.keys()) if (!keys.has(k)) setTimeout(() => this.sheets.delete(k), 1000);
    this.after.splice(0).forEach((f) => f());
  };

  private write(how: 'push' | 'replace') {
    if (how === 'push') this.index++;
    const { tab, stack } = this.state.get();
    if (!stack.length) this.root = this.index;
    const url = href(stack.findLast((e) => !e.local)?.path ?? this.cfg.tabPaths[tab]);
    const s: Saved = { v: 1, i: this.index, r: this.root, tab, stack };
    if (how === 'push') history.pushState(s, '', url);
    else history.replaceState(s, '', url);
  }

  /** Opens an in-app path on top. Tab paths switch tab instead. */
  push = (path: string): void => {
    if (this.leaving) return void this.after.push(() => this.push(path));
    const tab = this.tabAt(path);
    if (tab) return this.switchTab(tab);
    if (!this.cfg.exists(path)) return;
    const { stack } = this.state.get();
    // A double tap must not open the same screen twice.
    if (stack.at(-1)?.path === path && !stack.at(-1)?.local) return;
    const swap = this.beside && this.fromTabs && stack.length > 0 && !this.cfg.isSheet?.(path);
    this.instant = swap;
    this.state.set((s) => ({ ...s, stack: [...(swap ? [] : s.stack), { key: this.key(), path }] }));
    this.write(swap ? 'replace' : 'push');
  };
  /** Marks what is opened during this event as coming from the tabs underneath. */
  touchedTabs = () => {
    this.fromTabs = true;
    setTimeout(() => (this.fromTabs = false));
  };
  /** Swaps the top screen without animation, for example after signing in. */
  replace = (path: string) => {
    this.instant = true;
    const tab = this.tabAt(path);
    this.state.set((s) => (tab ? { tab, stack: [] } : { ...s, stack: [...s.stack.slice(0, -1), { key: this.key(), path }] }));
    this.write('replace');
  };
  /** Shows any element as a sheet that fits its content. Back, swipe down and a tap outside close it. */
  present = (node: ReactNode, label: string): void => {
    if (this.leaving) return void this.after.push(() => this.present(node, label));
    const key = this.key();
    this.sheets.set(key, { node, label });
    this.instant = false;
    this.state.set((s) => ({ ...s, stack: [...s.stack, { key, path: '', local: true }] }));
    this.write('push');
  };
  isSheet = (path: string) => !!this.cfg.isSheet?.(path);
  sheet = (key: string) => this.sheets.get(key);

  back = () => {
    if (this.index > 0) {
      this.leaving = true;
      history.back();
    } else if (this.state.get().stack.length) {
      this.state.set((s) => ({ ...s, stack: s.stack.slice(0, -1) }));
      this.write('replace');
    }
  };
  /** Closes everything above the tabs, then runs `then`. */
  popToRoot = (then?: () => void): void => {
    if (this.leaving) return void this.after.push(() => this.popToRoot(then));
    const n = this.state.get().stack.length;
    if (!n) return then?.();
    if (then) this.after.push(then);
    if (this.index > this.root) {
      this.leaving = true;
      history.go(this.root - this.index);
    } else {
      this.state.set((s) => ({ ...s, stack: [] }));
      this.write('replace');
      this.after.splice(0).forEach((f) => f());
    }
  };

  /**
   * Android back from any other tab returns to Home once, then leaves the app: only the step away
   * from Home adds a history entry.
   */
  switchTab = (tab: TabId): void => {
    // The browser takes a moment to go back. Going back once more meanwhile would undo this.
    if (this.leaving) return void this.after.push(() => this.switchTab(tab));
    const s = this.state.get();
    if (s.stack.length) return this.popToRoot(() => this.switchTab(tab));
    if (s.tab === tab) {
      this.reselect.get(tab)?.forEach((f) => f());
      return;
    }
    this.instant = true;
    if (tab === 'home' && this.index > 0) {
      this.leaving = true;
      return history.back();
    }
    this.state.set({ tab, stack: [] });
    this.write(s.tab === 'home' ? 'push' : 'replace');
  };
  onReselect(tab: TabId, cb: () => void): () => void {
    let s = this.reselect.get(tab);
    if (!s) this.reselect.set(tab, (s = new Set()));
    s.add(cb);
    return () => s.delete(cb);
  }
}
