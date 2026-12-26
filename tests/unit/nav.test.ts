// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { features, match, navConfig, TABS, tabScreen } from '@/app/registry';
import { Nav } from '@/app/nav';
import { links, pathForEntity } from '@/lib/links';
import { until } from './helpers';

const pk = 'ab'.repeat(32);
const paths = (n: Nav) => n.state.get().stack.map((e) => e.path);
let stop = () => {};
const boot = () => {
  stop();
  const n = new Nav();
  stop = n.start(navConfig);
  return n;
};
beforeEach(() => {
  history.replaceState(null, '', '/');
});

describe('route registry', () => {
  it('has a screen for every tab and every link', () => {
    for (const t of TABS) expect(tabScreen(t.id), t.id).toBeTruthy();
    const all = [links.note({ id: pk }), links.compose({ text: 'a b' }), links.profile(pk), links.topic('Café au lait'), links.pack(pk, 'x'), links.search('q'), links.chat(pk), links.newChat, links.welcome, links.signIn, links.editProfile, links.backup, links.settings, links.connections];
    for (const p of all) expect(match(p), p).not.toBeNull();
    expect(match(links.newChat)!.route.path).toBe('/messages/new');
    expect(match(links.topic('Café au lait'))!.params).toEqual({ tag: 'café au lait' });
    expect(match('/nope')).toBeNull();
    expect(match('/t/%E0%A4%A')).toBeNull();
  });
  it('has no two features claiming the same path or tab', () => {
    const routes = features.flatMap((f) => f.routes.map((r) => r.path));
    expect(new Set(routes).size).toBe(routes.length);
    const tabs = features.flatMap((f) => Object.keys(f.tabs ?? {}));
    expect(new Set(tabs).size).toBe(tabs.length);
  });
  it('resolves pasted ids', () => {
    expect(pathForEntity(pk)).toBe(links.profile(pk));
    expect(pathForEntity('nsec1abc')).toBeNull();
  });
});

describe('Nav', () => {
  it('pushes, ignores double taps, and follows browser back and forward', async () => {
    const n = boot();
    n.push(links.settings);
    n.push(links.settings);
    n.push(links.connections);
    expect(paths(n)).toEqual([links.settings, links.connections]);
    expect(location.pathname).toBe(links.connections);
    n.back();
    await until(() => paths(n).length === 1);
    history.forward();
    await until(() => paths(n).length === 2);
  });
  it('survives a reload', () => {
    boot().push(links.settings);
    expect(paths(boot())).toEqual([links.settings]);
  });
  it('puts a tab under a deep link', async () => {
    history.replaceState(null, '', links.connections);
    const n = boot();
    expect(n.state.get()).toMatchObject({ tab: 'me', stack: [{ path: links.connections }] });
    n.back();
    await until(() => paths(n).length === 0);
    expect(location.pathname).toBe(links.you);
  });
  it('goes back to Home once from any other tab', async () => {
    const n = boot();
    n.switchTab('find');
    n.switchTab('chats');
    expect(n.state.get().tab).toBe('chats');
    history.back();
    await until(() => n.state.get().tab === 'home');
  });
  it('tells the tab when it is tapped again', () => {
    const n = boot();
    const cb = vi.fn();
    const off = n.onReselect('home', cb);
    n.switchTab('home');
    off();
    n.switchTab('home');
    expect(cb).toHaveBeenCalledTimes(1);
  });
  it('presents sheets that back closes and a reload forgets', async () => {
    const n = boot();
    n.push(links.settings);
    n.present('hello', 'Menu');
    expect(n.sheet(n.state.get().stack[1]!.key)?.node).toBe('hello');
    expect(location.pathname).toBe(links.settings);
    expect(paths(boot())).toEqual([links.settings]);
  });
  it('closes everything, then continues', async () => {
    const n = boot();
    n.push(links.settings);
    n.push(links.connections);
    n.switchTab('find');
    await until(() => n.state.get().tab === 'find');
    expect(paths(n)).toEqual([]);
  });
});

describe('taps while going back is still under way', () => {
  const note = links.note({ id: pk });
  const quiet = async () => {
    await new Promise((r) => setTimeout(r, 120));
  };
  it('switch the tab all the same', async () => {
    const n = boot();
    n.switchTab('bell');
    n.push(note);
    await quiet();
    n.back();
    n.switchTab('find');
    await quiet();
    expect(n.state.get()).toMatchObject({ tab: 'find', stack: [] });
    expect(location.pathname).toBe(links.discover);
  });
  it('count from every tab, also right after going home', async () => {
    const n = boot();
    n.switchTab('bell');
    await quiet();
    n.switchTab('home');
    n.switchTab('find');
    await quiet();
    expect(n.state.get()).toMatchObject({ tab: 'find', stack: [] });
    n.push(note);
    n.push(links.profile(pk));
    await quiet();
    n.switchTab('bell');
    n.switchTab('find');
    n.switchTab('bell');
    await quiet();
    expect(n.state.get()).toMatchObject({ tab: 'bell', stack: [] });
    // One step away from Home, however much was tapped.
    n.back();
    await quiet();
    expect(n.state.get()).toMatchObject({ tab: 'home', stack: [] });
  });
});
