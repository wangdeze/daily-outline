import type { BlockRecord, SpaceId } from '../types';

export interface UndoEntry {
  /** Whether consecutive pure typing edits on the same block can merge into this entry */
  coalesceKey?: string;
  timestamp: number;
  /** Snapshot of every touched block BEFORE the mutation (null means block did not exist yet) */
  before: Array<{ id: string; record: BlockRecord | null }>;
  /** Snapshot of every touched block AFTER the mutation */
  after: BlockRecord[];
  focusBefore: string | null;
  focusAfter: string | null;
}

export interface SpaceHistory {
  past: UndoEntry[];
  future: UndoEntry[];
}

export const UNDO_COALESCE_MS = 800;
export const MAX_UNDO_STEPS = 100;

export function createEmptyHistory(): SpaceHistory {
  return { past: [], future: [] };
}

/**
 * Captures a mutation into the space's undo stack.
 * Consecutive content edits on the same block within `UNDO_COALESCE_MS` merge into a single step.
 */
export function pushUndoEntry(
  history: SpaceHistory,
  prevAll: BlockRecord[],
  changed: BlockRecord[],
  options: {
    coalesceKey?: string;
    focusBefore: string | null;
    focusAfter: string | null;
    now?: number;
  }
): SpaceHistory {
  if (changed.length === 0) return history;
  const now = options.now ?? Date.now();

  const prevMap = new Map(prevAll.map((r) => [r.id, r]));
  const last = history.past[history.past.length - 1];

  // Coalesce rapid typing on the same block into a single undo step
  if (
    options.coalesceKey &&
    last &&
    last.coalesceKey === options.coalesceKey &&
    now - last.timestamp <= UNDO_COALESCE_MS
  ) {
    const mergedAfterMap = new Map(last.after.map((r) => [r.id, r]));
    const mergedBefore = [...last.before];
    const beforeIds = new Set(mergedBefore.map((b) => b.id));

    for (const rec of changed) {
      mergedAfterMap.set(rec.id, rec);
      if (!beforeIds.has(rec.id)) {
        beforeIds.add(rec.id);
        mergedBefore.push({ id: rec.id, record: prevMap.get(rec.id) ?? null });
      }
    }

    const updatedLast: UndoEntry = {
      ...last,
      timestamp: now,
      before: mergedBefore,
      after: Array.from(mergedAfterMap.values()),
      focusAfter: options.focusAfter,
    };

    return {
      past: [...history.past.slice(0, -1), updatedLast],
      future: [],
    };
  }

  const entry: UndoEntry = {
    coalesceKey: options.coalesceKey,
    timestamp: now,
    before: changed.map((c) => ({
      id: c.id,
      record: prevMap.get(c.id) ?? null,
    })),
    after: changed,
    focusBefore: options.focusBefore,
    focusAfter: options.focusAfter,
  };

  const nextPast = [...history.past, entry];
  if (nextPast.length > MAX_UNDO_STEPS) {
    nextPast.splice(0, nextPast.length - MAX_UNDO_STEPS);
  }

  return {
    past: nextPast,
    future: [],
  };
}

export interface UndoApplyResult {
  history: SpaceHistory;
  recordsToApply: BlockRecord[];
  nextAll: BlockRecord[];
  focusId: string | null;
}

function mergeRecordsIntoAll(
  currentAll: BlockRecord[],
  updates: BlockRecord[]
): BlockRecord[] {
  if (updates.length === 0) return currentAll;
  const map = new Map(updates.map((r) => [r.id, r]));
  const seen = new Set<string>();
  const next = currentAll.map((r) => {
    const u = map.get(r.id);
    if (u) {
      seen.add(r.id);
      return u;
    }
    return r;
  });
  for (const u of updates) {
    if (!seen.has(u.id)) next.push(u);
  }
  return next;
}

/**
 * Reverts the latest entry on `history.past`.
 * Refreshes `updatedAt = now` on every reverted block so LWW cloud sync
 * properly propagates the undo (including resurrecting soft-deleted blocks).
 */
export function applyUndo(
  history: SpaceHistory,
  currentAll: BlockRecord[],
  now: number = Date.now()
): UndoApplyResult | null {
  if (history.past.length === 0) return null;

  const entry = history.past[history.past.length - 1];
  const currentMap = new Map(currentAll.map((r) => [r.id, r]));
  const afterMap = new Map(entry.after.map((r) => [r.id, r]));

  const recordsToApply: BlockRecord[] = [];
  for (const item of entry.before) {
    const liveCurrent = currentMap.get(item.id);
    if (item.record !== null) {
      // Restore previous block state with a fresh timestamp and latest known baseRev
      recordsToApply.push({
        ...item.record,
        baseRev: liveCurrent?.baseRev ?? item.record.baseRev,
        updatedAt: now,
      });
    } else {
      // Block was newly created in this step -> soft-delete it on undo
      const created = liveCurrent ?? afterMap.get(item.id);
      if (created) {
        recordsToApply.push({
          ...created,
          deletedAt: now,
          updatedAt: now,
        });
      }
    }
  }

  return {
    history: {
      past: history.past.slice(0, -1),
      future: [...history.future, entry],
    },
    recordsToApply,
    nextAll: mergeRecordsIntoAll(currentAll, recordsToApply),
    focusId: entry.focusBefore,
  };
}

/**
 * Re-applies the latest entry on `history.future` with fresh `updatedAt = now`.
 */
export function applyRedo(
  history: SpaceHistory,
  currentAll: BlockRecord[],
  now: number = Date.now()
): UndoApplyResult | null {
  if (history.future.length === 0) return null;

  const entry = history.future[history.future.length - 1];
  const currentMap = new Map(currentAll.map((r) => [r.id, r]));

  const recordsToApply: BlockRecord[] = entry.after.map((rec) => {
    const liveCurrent = currentMap.get(rec.id);
    return {
      ...rec,
      baseRev: liveCurrent?.baseRev ?? rec.baseRev,
      updatedAt: now,
    };
  });

  return {
    history: {
      past: [...history.past, entry],
      future: history.future.slice(0, -1),
    },
    recordsToApply,
    nextAll: mergeRecordsIntoAll(currentAll, recordsToApply),
    focusId: entry.focusAfter,
  };
}

export type UndoHistoryBySpace = Record<SpaceId, SpaceHistory>;

export function createInitialSpaceHistories(): UndoHistoryBySpace {
  return {
    work: createEmptyHistory(),
    life: createEmptyHistory(),
  };
}
