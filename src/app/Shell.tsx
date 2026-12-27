import { createElement, memo, Suspense, useDeferredValue, useEffect, useLayoutEffect, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import { links } from '../lib/links.ts';
import { useStore } from '../lib/store.ts';
import { useMe } from '../nostr/hooks.ts';
import { client } from '../nostr/instance.ts';
import { NavigateContext, PresentContext, ScreenContext, type ScreenInfo } from '../ui/screen-context.ts';
import { Stack, type StackEntry } from '../ui/Stack.tsx';
import { TabBar } from '../ui/TabBar.tsx';
import { EmptyState } from '../ui/List.tsx';
import { APP_NAME } from '../config-static.ts';
import { useWide } from '../ui/useWide.ts';
import { readKey, runShortcut } from './shortcuts.ts';
import { ShortcutSheet } from './ShortcutSheet.tsx';
import { clearStage, stage } from '../ui/stage.ts';
import { Toaster } from '../ui/Toast.tsx';
import { useBadges } from './badges.ts';
import { ErrorBoundary } from './ErrorBoundary.tsx';
import type { LazyScreen } from './feature.ts';
import type { Entry, TabId } from './nav.ts';
import { nav } from './navigation.ts';
import { features, match, TABS, tabScreen } from './registry.ts';
import { RouteContext, type RouteInfo } from './route-context.ts';
import css from './Shell.module.css';

function Frame({ screen, info, route, sheet }: { screen: ComponentType; info: ScreenInfo; route: RouteInfo; sheet?: boolean }) {
  return (
    <ScreenContext value={info}>
      <RouteContext value={route}>
        <ErrorBoundary>
          <Suspense fallback={<div className={sheet ? css['sheetBlank'] : css['blank']} />}>{createElement(screen)}</Suspense>
        </ErrorBoundary>
      </RouteContext>
    </ScreenContext>
  );
}

function TabPane({ id, active, visible }: { id: TabId; active: boolean; visible: boolean }) {
  const info = useMemo<ScreenInfo>(() => ({ active, presentation: 'tab', close: () => undefined, onReselect: (cb) => nav.onReselect(id, cb) }), [active, id]);
  const route = useMemo<RouteInfo>(() => ({ path: TABS.find((t) => t.id === id)!.path, params: {}, query: new URLSearchParams() }), [id]);
  const screen = tabScreen(id);
  return (
    <div className={css['pane']} data-hidden={visible ? undefined : ''} inert={!visible}>
      {screen && <Frame screen={screen} info={info} route={route} />}
    </div>
  );
}

const showKeys = () => nav.present(<ShortcutSheet />, 'Keyboard shortcuts');

/** Tabs stay mounted after their first visit, which is what keeps their scroll position. */
const Tabs = memo(function Tabs({ tab, covered, wide, empty }: { tab: TabId; covered: boolean; wide: boolean; empty: boolean }) {
  const [visited, setVisited] = useState<TabId[]>([tab]);
  if (!visited.includes(tab)) setVisited([...visited, tab]);
  const badges = useBadges();
  return (
    <main className={css['tabs']}>
      {visited.map((id) => (
        <TabPane key={id} id={id} visible={id === tab} active={id === tab && !covered} />
      ))}
      <TabBar
        items={TABS.map((t) => ({ ...t, ...(badges[t.id] ? { badge: badges[t.id]! } : {}) }))}
        current={tab}
        rail={wide}
        title={APP_NAME}
        onHelp={showKeys}
        onPick={(id) => nav.switchTab(id as TabId)}
        onCompose={() => nav.push(links.compose())}
      />
      {wide && empty && (
        <aside className={css['aside']} aria-label="Open note">
          <EmptyState pose="idle" title="Nothing open">
            Pick a note or a person and it shows up here, next to the list.
          </EmptyState>
        </aside>
      )}
    </main>
  );
});

function Pushed({ entry, active }: { entry: Entry; active: boolean }): ReactNode {
  const m = useMemo(() => (entry.local ? null : match(entry.path)), [entry]);
  const presentation = m?.route.presentation ?? (entry.local ? 'sheet' : 'push');
  const info = useMemo<ScreenInfo>(() => ({ active, presentation, close: nav.back, onReselect: () => () => undefined }), [active, presentation]);
  const route = useMemo<RouteInfo>(() => ({ path: entry.path, params: m?.params ?? {}, query: m?.query ?? new URLSearchParams() }), [entry, m]);
  if (entry.local) return <ScreenContext value={info}>{nav.sheet(entry.key)?.node}</ScreenContext>;
  return m && <Frame screen={m.route.screen} info={info} route={route} sheet={presentation === 'sheet'} />;
}

/** Welcome replaces the tabs until there is an account; sign-in screens can still be pushed on top. */
function Welcome({ covered }: { covered: boolean }) {
  const info = useMemo<ScreenInfo>(() => ({ active: !covered, presentation: 'push', close: () => undefined, onReselect: () => () => undefined }), [covered]);
  const route = useMemo<RouteInfo>(() => ({ path: links.welcome, params: {}, query: new URLSearchParams() }), []);
  const m = match(links.welcome);
  return m && <Frame screen={m.route.screen} info={info} route={route} />;
}

function Scenes() {
  const scene = useStore(stage);
  return scene && <scene.Stage key={scene.n} scene={scene} onDone={clearStage} />;
}

export function Shell() {
  const { tab, stack } = useStore(nav.state);
  const me = useMe();

  useEffect(() => {
    if (!me) return;
    const stops: (() => void)[] = [];
    let gone = false;
    // The first notes come before everything that only works in the background.
    const wait = setTimeout(() => {
      for (const s of features.flatMap((f) => f.services ?? []))
        void s.load().then(
          (m) => {
            if (!gone) stops.push(m.start({ client, pubkey: me }));
          },
          () => undefined,
        );
    }, 500);
    return () => {
      gone = true;
      clearTimeout(wait);
      stops.forEach((f) => f());
    };
  }, [me]);

  useEffect(() => {
    // Everything else loads once the first screen has settled, one at a time.
    const screens = features.flatMap((f) => [...Object.values(f.tabs ?? {}), ...f.routes.map((r) => r.screen)]).filter((s): s is LazyScreen => 'preload' in s);
    const t = setTimeout(async () => {
      for (const s of screens) await s.preload().catch(() => undefined);
    }, 1200);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key === 'Escape') {
        if (nav.state.get().stack.length) nav.back();
        return;
      }
      // Behind a sheet nothing else is in use.
      const last = nav.state.get().stack.at(-1);
      if (!me || (last && (last.local || nav.isSheet(last.path)))) return;
      const target = e.target instanceof Element ? e.target : null;
      const id = readKey(e, target, !!target?.closest('[data-layer]'));
      if (!id || id === 'back') return;
      nav.touchedTabs();
      if (id === 'compose') nav.push(links.compose());
      else if (id === 'help') showKeys();
      else if (id === 'search') nav.push(links.search(''));
      else if (!runShortcut(id)) return;
      e.preventDefault();
    };
    addEventListener('keydown', press);
    return () => removeEventListener('keydown', press);
  }, [me]);

  // Before the first step into the app there is only one thing to look at.
  const wide = useWide() && !!me;
  useLayoutEffect(() => {
    nav.beside = wide;
  }, [wide]);

  const entries = useMemo<StackEntry[]>(
    () =>
      stack.map((e, i) => {
        const r = e.local ? null : match(e.path)?.route;
        return {
          key: e.key,
          presentation: r?.presentation ?? (e.local ? 'sheet' : 'push'),
          size: e.local ? 'auto' : (r?.size ?? 'full'),
          label: r?.label ?? nav.sheet(e.key)?.label ?? '',
          node: <Pushed entry={e} active={i === stack.length - 1} />,
        };
      }),
    [stack],
  );
  const covered = wide ? entries.some((e) => e.presentation === 'sheet') : stack.length > 0;
  // The tab underneath hears of it a moment later, so the new screen starts moving first.
  const settled = useDeferredValue(covered);
  return (
    <NavigateContext value={nav.push}>
      <PresentContext value={nav.present}>
      <div className={css['app']} data-beside={wide ? '' : undefined} data-guest={me ? undefined : ''}>
        {/* Tabs are keyed by account: another person's app starts clean. */}
        <Stack base={me ? <Tabs key={me} tab={tab} covered={settled} wide={wide} empty={wide && !entries.some((e) => e.presentation === 'push')} /> : <Welcome covered={covered} />} entries={entries} onPop={nav.back} instant={nav.instant} beside={wide} onBaseClick={nav.touchedTabs} />
        <Scenes />
        <Toaster />
      </div>
      </PresentContext>
    </NavigateContext>
  );
}
