import { describe, expect, it } from 'vitest';
import { buildThread, isReply, replyTags, threadRefs } from '@/nostr/threads';
import { someone } from './helpers';

const [a, b] = [someone(), someone()];
describe('threads', () => {
  const root = a.sign(1, 'root', [], 1);
  const r1 = b.sign(1, 'r1', replyTags(root), 2);
  const r2 = a.sign(1, 'r2', replyTags(r1), 3);
  it('writes NIP-10 tags', () => {
    expect(r1.tags).toEqual([['e', root.id, '', 'root', a.pk], ['p', a.pk]]);
    expect(threadRefs(r2)).toMatchObject({ root: { id: root.id }, parent: { id: r1.id } });
    expect(r2.tags.filter((t) => t[0] === 'p').map((t) => t[1]).sort()).toEqual([a.pk, b.pk].sort());
  });
  it('reads the positional form and ignores quotes', () => {
    const e = b.sign(1, '', [['e', root.id], ['e', r1.id]]);
    expect(threadRefs(e)).toMatchObject({ root: { id: root.id }, parent: { id: r1.id } });
    expect(isReply(b.sign(1, '', [['e', root.id, '', 'mention']]))).toBe(false);
  });
  it('orders depth first and keeps orphans', () => {
    const r3 = b.sign(1, 'r3', replyTags(root), 4);
    const orphan = b.sign(1, 'orphan', [['e', root.id, '', 'root'], ['e', 'f'.repeat(64), '', 'reply']], 5);
    const loop = b.sign(1, 'late', replyTags(r2), 6);
    expect(buildThread(root.id, [orphan, r3, loop, r2, r1, root]).map((r) => [r.event.content, r.depth])).toEqual([
      ['r1', 0], ['r2', 1], ['late', 2], ['r3', 0], ['orphan', 0],
    ]);
  });
});
