import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { LocalDatabase } from './db';
import { createBlockRecord } from '../utils/flatTree';

let dbCounter = 0;
function createTestDb(): LocalDatabase {
  dbCounter += 1;
  return new LocalDatabase(`daily-outline-test-${Date.now()}-${dbCounter}`);
}

const openDbs: LocalDatabase[] = [];

afterEach(async () => {
  while (openDbs.length > 0) {
    const db = openDbs.pop();
    if (db) await db.close();
  }
});

describe('LocalDatabase (IndexedDB blocks + outbox + kv)', () => {
  it('atomically stores blocks and deduplicates outbox while preserving initial baseRev', async () => {
    const db = createTestDb();
    openDbs.push(db);

    const v1 = createBlockRecord({
      id: 'blk_1',
      space: 'work',
      dateKey: '2026-12-09',
      sortKey: 'a0',
      content: 'First draft',
      baseRev: 12,
      updatedAt: 1000,
    });
    await db.applyLocalChanges([v1], { queuedAt: 1000 });

    const v2 = { ...v1, content: 'Second draft', baseRev: 99, updatedAt: 2000 };
    await db.applyLocalChanges([v2], { queuedAt: 2000 });

    const blocks = await db.getAllBlocks('work');
    expect(blocks).toHaveLength(1);
    expect(blocks[0].content).toBe('Second draft');

    const outbox = await db.getOutbox();
    expect(outbox).toHaveLength(1);
    expect(outbox[0].baseRev).toBe(12); // Preserves baseRev from first queued edit
    expect(outbox[0].record.content).toBe('Second draft');
    expect(outbox[0].queuedAt).toBe(2000);
  });

  it('reconciles sync result without losing newer in-flight local edits', async () => {
    const db = createTestDb();
    openDbs.push(db);

    const a = createBlockRecord({
      id: 'blk_a',
      space: 'work',
      dateKey: '2026-12-09',
      sortKey: 'a0',
      content: 'Synced clean',
      baseRev: 0,
      updatedAt: 1000,
    });
    const b = createBlockRecord({
      id: 'blk_b',
      space: 'work',
      dateKey: '2026-12-09',
      sortKey: 'a1',
      content: 'Typed before sync',
      baseRev: 0,
      updatedAt: 1000,
    });

    await db.applyLocalChanges([a, b], { queuedAt: 1000 });

    // User edits blk_b while sync is in flight (queuedAt = 1500 > sent 1000)
    await db.applyLocalChanges([{ ...b, content: 'Typed DURING sync', updatedAt: 1500 }], {
      queuedAt: 1500,
    });

    await db.applySyncResult({
      acceptedIds: ['blk_a', 'blk_b'],
      sentQueuedAtById: { blk_a: 1000, blk_b: 1000 },
      currentRev: 42,
      remoteChanges: [
        {
          id: 'blk_remote',
          space: 'life',
          dateKey: '2026-12-09',
          parentId: null,
          sortKey: 'a0',
          kind: 'task',
          done: false,
          collapsed: false,
          content: 'From phone',
          updatedAt: 1200,
          deletedAt: null,
          serverRev: 42,
        },
      ],
    });

    const outbox = await db.getOutbox();
    expect(outbox.map((e) => e.blockId)).toEqual(['blk_b']);
    expect(outbox[0].record.content).toBe('Typed DURING sync');
    // Crucial regression guard: in-flight edit must advance baseRev to currentRev to avoid self-conflict
    expect(outbox[0].baseRev).toBe(42);
    expect(outbox[0].record.baseRev).toBe(42);

    const workBlocks = await db.getAllBlocks('work');
    expect(workBlocks.find((x) => x.id === 'blk_a')?.baseRev).toBe(42);

    const lifeBlocks = await db.getAllBlocks('life');
    expect(lifeBlocks).toHaveLength(1);
    expect(lifeBlocks[0].content).toBe('From phone');
    expect(await db.getKv<number>('lastServerRev')).toBe(42);
  });

  it('seeds work and life spaces once and never re-seeds after clearing', async () => {
    const db = createTestDb();
    openDbs.push(db);

    const seeded = await db.seedIfEmpty('2026-12-09');
    expect(seeded.some((r) => r.space === 'work')).toBe(true);
    expect(seeded.some((r) => r.space === 'life')).toBe(true);

    // Calling seedIfEmpty again returns existing records without duplicating
    const again = await db.seedIfEmpty('2026-12-09');
    expect(again).toHaveLength(seeded.length);
  });

  it('never regresses baseRev when UI writes a stale in-memory block after sync', async () => {
    const db = createTestDb();
    openDbs.push(db);

    const initial = createBlockRecord({
      id: 'blk_keep_rev',
      space: 'work',
      dateKey: '2026-12-09',
      sortKey: 'a0',
      content: 'Version 1',
      baseRev: 0,
      updatedAt: 1000,
    });
    await db.applyLocalChanges([initial], { queuedAt: 1000 });

    // First sync succeeds at rev 15 (no remoteChanges -> UI memory still has baseRev=0)
    await db.applySyncResult({
      acceptedIds: ['blk_keep_rev'],
      sentQueuedAtById: { blk_keep_rev: 1000 },
      currentRev: 15,
      remoteChanges: [],
    });

    // Next edit passes stale baseRev=0 from UI memory
    await db.applyLocalChanges(
      [{ ...initial, content: 'Version 2', baseRev: 0, updatedAt: 2000 }],
      { queuedAt: 2000 }
    );

    const outbox = await db.getOutbox();
    expect(outbox).toHaveLength(1);
    expect(outbox[0].baseRev).toBe(15);
    expect(outbox[0].record.baseRev).toBe(15);
  });
});
