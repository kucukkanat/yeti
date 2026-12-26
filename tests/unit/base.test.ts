import { expect, it } from 'vitest';
import { fromHref, href } from '@/lib/base';

it('adds and removes the folder the app is served from', () => {
  expect(href('/', '/yeti')).toBe('/yeti/');
  expect(href('/p/npub1', '/yeti')).toBe('/yeti/p/npub1');
  expect(fromHref('/yeti/p/npub1', '/yeti')).toBe('/p/npub1');
  expect(fromHref('/yeti/', '/yeti')).toBe('/');
  expect(fromHref('/yeti', '/yeti')).toBe('/');
  expect(fromHref('/yetis/p', '/yeti')).toBe('/yetis/p');
  expect(fromHref('/discover', '')).toBe('/discover');
});
