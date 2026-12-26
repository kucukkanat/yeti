import { describe, expect, it, vi } from 'vitest';
import { matchFilter } from 'nostr-tools/filter';
import { EventStore, matcher, refKey } from '@/nostr/event-store';
import { someone } from './helpers';

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('matcher', () => {
  it('says the same as nostr-tools', () => {
    const [a, b] = [someone(), someone()];
    const events = [a.sign(1, 'x', [['t', 'bread'], ['e', 'f1']], 100), a.sign(7, '+', [['e', 'f1'], ['t']], 200), b.sign(1, 'y', [], 200), b.sign(0, '{}', [['p', a.pk]], 300)];
    const filters = [{}, { ids: [] }, { ids: [events[1]!.id] }, { kinds: [1] }, { kinds: [] }, { authors: [a.pk] }, { authors: [a.pk, b.pk], kinds: [1, 7] }, { '#t': ['bread'] }, { '#t': [] }, { '#e': ['f1', 'f2'], kinds: [7] }, { '#p': [a.pk] }, { since: 200 }, { until: 200 }, { since: 150, until: 250 }, { since: 0, until: 0 }, { search: 'x', limit: 1 }];
    for (const f of filters) for (const e of events) expect([f, matcher(f)(e)]).toEqual([f, matchFilter(f, e)]);
  });
});

describe('EventStore', () => {
  it('dedupes, sorts and limits', () => {
    const s = new EventStore();
    const a = someone();
    const [x, y, z] = [a.sign(1, 'x', [], 100), a.sign(1, 'y', [], 300), a.sign(1, 'z', [['t', 'bread']], 200)];
    for (const e of [x, y, z]) expect(s.add(e)).toBe(true);
    expect(s.add(x)).toBe(false);
    expect(s.query({ kinds: [1] }).map((e) => e.content)).toEqual(['y', 'z', 'x']);
    expect(s.query({ authors: [a.pk], limit: 1 })).toEqual([y]);
    expect(s.query({ '#t': ['bread'] })).toEqual([z]);
    expect(s.query({ kinds: [1], since: 150, until: 250 })).toEqual([z]);
    expect(s.query({ kinds: [1], authors: [someone().pk] })).toEqual([]);
  });

  it('keeps only the newest replaceable version', () => {
    const s = new EventStore();
    const a = someone();
    const [old, now] = [a.sign(0, '{}', [], 100), a.sign(0, '{"name":"A"}', [], 200)];
    s.add(now);
    expect(s.add(old)).toBe(false);
    expect(s.replaceable(0, a.pk)).toEqual(now);
    const [p1, p2] = [a.sign(39089, '', [['d', '1']], 1), a.sign(39089, '', [['d', '2']], 1)];
    s.add(p1);
    s.add(p2);
    expect(s.query({ kinds: [39089] })).toHaveLength(2);
    expect(s.replaceable(39089, a.pk, '2')).toEqual(p2);
  });

  it('honours deletes by the author only, also when they arrive first', () => {
    const s = new EventStore();
    const [a, b] = [someone(), someone()];
    const note = a.sign(1, 'x');
    s.add(note);
    s.add(b.sign(5, '', [['e', note.id]]));
    expect(s.has(note.id)).toBe(true);
    s.add(a.sign(5, '', [['e', note.id]]));
    expect(s.has(note.id)).toBe(false);
    expect(s.add(note)).toBe(false);
  });

  it('ignores expired events', () => {
    expect(new EventStore().add(someone().sign(1, 'x', [['expiration', '100']]))).toBe(false);
  });

  it('batches notifications', async () => {
    const s = new EventStore();
    const a = someone();
    const list = vi.fn();
    const refs = vi.fn();
    s.watch([{ kinds: [1] }], list);
    const root = a.sign(1, 'root');
    const off = s.watchKey(refKey(root.id), refs);
    s.add(root);
    s.add(a.sign(1, 're', [['e', root.id]]));
    s.add(a.sign(7, '+', [['e', root.id]]));
    await tick();
    expect(list).toHaveBeenCalledTimes(1);
    expect(list.mock.calls[0]![0].added).toHaveLength(2);
    expect(refs).toHaveBeenCalledTimes(1);
    off();
    s.add(a.sign(7, '-', [['e', root.id]]));
    await tick();
    expect(refs).toHaveBeenCalledTimes(1);
  });

  it('forgets what came first, but nothing that is watched, kept or a list', () => {
    const s = new EventStore();
    const gone: string[] = [];
    s.onchange = (_a, id) => id && gone.push(id);
    const a = someone();
    const notes = Array.from({ length: 10 }, (_, i) => a.sign(1, `n${i}`, [['t', 'x']], i));
    const like = someone().sign(7, '+', [['e', notes[1]!.id]]);
    for (const e of [a.sign(0, '{}'), ...notes, like]) s.add(e);
    s.watchKey(refKey(notes[1]!.id), () => undefined);
    expect(s.trim(5, (e) => e.id === notes[0]!.id)).toBe(7);
    expect(s.query({ kinds: [1] }).map((e) => e.content)).toEqual(['n9', 'n1', 'n0']);
    expect(s.query({ '#t': ['x'] })).toHaveLength(3);
    expect(s.has(like.id)).toBe(true);
    expect(s.replaceable(0, a.pk)).toBeTruthy();
    // Only from memory: the copy on disk stays.
    expect(gone).toEqual([]);
  });
});
