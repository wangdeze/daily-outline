import { describe, expect, it } from 'vitest';
import { createBlockRecord } from '../utils/flatTree';
import { takeSyncBatch } from './syncEngine';

function entry(content: string) {
  const record = createBlockRecord({ content, space: 'work', dateKey: '2026-12-17', sortKey: 'a0' });
  return { blockId: record.id, baseRev: 0, queuedAt: 0, record };
}

describe('sync request limits', () => {
  it('splits UTF-8 and image-heavy data without skipping the next pending block', () => {
    const pending = [entry('图'.repeat(900_000)), entry('A'.repeat(1_600_000)), entry('text')];
    const first = takeSyncBatch(pending);
    expect(first).toHaveLength(1);
    expect([...first, ...takeSyncBatch(pending.slice(first.length))]).toEqual(pending);
  });

  it('keeps the original count limit and permits pull-only requests', () => {
    expect(takeSyncBatch([])).toEqual([]);
    expect(takeSyncBatch(Array.from({ length: 201 }, () => entry('小条目')))).toHaveLength(200);
  });
});
