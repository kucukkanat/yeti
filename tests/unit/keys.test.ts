// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { WheelSteps } from '@/features/feed/wheel';
import { Nav } from '@/app/nav';
import { navConfig } from '@/app/registry';
import { readKey } from '@/app/shortcuts';
import { links } from '@/lib/links';
import { sleep, until } from './helpers';

const press = (key: string, o: Partial<KeyboardEvent> = {}) => ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...o });
const el = (html: string) => {
  document.body.innerHTML = html;
  return document.body.querySelector('[id=x]')!;
};

describe('keys', () => {
  it('reads letters anywhere but in a text field, and leaves browser shortcuts alone', () => {
    expect(readKey(press('j'), document.body, false)).toBe('next');
    expect(readKey(press('J', { shiftKey: true }), document.body, false)).toBe('next');
    expect(readKey(press('?', { shiftKey: true }), document.body, false)).toBe('help');
    expect(readKey(press('l', { metaKey: true }), document.body, false)).toBeNull();
    for (const field of ['<input id="x">', '<textarea id="x"></textarea>', '<div contenteditable="true"><b id="x"></b></div>']) expect(readKey(press('j'), el(field), false)).toBeNull();
  });
  it('leaves Enter and Space to buttons and links, and arrows to an open screen', () => {
    const button = el('<button><i id="x"></i></button>');
    expect(readKey(press('Enter'), button, false)).toBeNull();
    expect(readKey(press(' '), button, false)).toBeNull();
    expect(readKey(press('ArrowDown'), button, false)).toBe('next');
    expect(readKey(press(' ', { shiftKey: true }), document.body, false)).toBe('pageUp');
    expect(readKey(press('ArrowDown'), document.body, true)).toBeNull();
    expect(readKey(press('j'), document.body, true)).toBe('next');
  });
});

describe('wheel', () => {
  const run = (events: [delta: number, gap: number][]) => {
    const w = new WheelSteps();
    let at = 1000;
    return events.map(([d, gap]) => w.add(d, (at += gap))).filter(Boolean);
  };
  const times = (n: number, delta: number, gap: number) => Array.from({ length: n }, (): [number, number] => [delta, gap]);
  it('takes one step per turn, however it is delivered', () => {
    for (const [n, d] of [[1, 100], [3, 100], [5, 100], [20, 15]] as const) expect(run(times(n, d, 12)), `${n} x ${d}`).toEqual([1]);
    expect(run(times(1, 10, 12))).toEqual([]);
  });
  it('ignores what a trackpad sends after the fingers left', () => {
    const fade = Array.from({ length: 70 }, (_, i): [number, number] => [Math.max(1, 90 * 0.93 ** i), 16]);
    expect(run(fade)).toEqual([1]);
    expect(run([...fade, [-60, 200], ...times(5, -40, 10)])).toEqual([1, -1]);
  });
  it('goes on for someone who keeps turning', () => {
    expect(run(times(20, 100, 50)).length).toBe(3);
  });
});

describe('screens next to the feed', () => {
  let stop = () => {};
  beforeEach(() => {
    stop();
    history.replaceState(null, '', '/');
  });
  it('a click in the feed swaps what is open; a sheet goes on top', async () => {
    const n = new Nav();
    stop = n.start(navConfig);
    n.beside = true;
    const paths = () => n.state.get().stack.map((e) => e.path);
    n.touchedTabs();
    n.push(links.topic('bread'));
    await sleep(5);
    n.touchedTabs();
    n.push(links.topic('cats'));
    expect(paths()).toEqual([links.topic('cats')]);
    await sleep(5);
    // From inside the open screen it goes deeper.
    n.push(links.topic('film'));
    expect(paths()).toEqual([links.topic('cats'), links.topic('film')]);
    n.touchedTabs();
    n.push(links.compose());
    expect(paths()).toEqual([links.topic('cats'), links.topic('film'), links.compose()]);
    let done = false;
    n.popToRoot(() => (done = true));
    await until(() => done);
    expect(paths()).toEqual([]);
    // A swap that leaves more steps in history than screens still closes everything.
    n.push(links.topic('cats'));
    n.push(links.topic('film'));
    n.touchedTabs();
    n.push(links.topic('bread'));
    expect(paths()).toEqual([links.topic('bread')]);
    done = false;
    n.popToRoot(() => (done = true));
    await until(() => done);
    expect([paths(), location.pathname]).toEqual([[], '/']);
  });
});
