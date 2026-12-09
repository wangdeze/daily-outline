import type { BlockKind, BlockRecord, OutlineBlock, SpaceId } from '../types';
import { createUlid } from './id';
import {
  compareRecords,
  generateFreshKeys,
  tryNKeysBetween,
} from './sortKey';

export interface FlatMutationResult {
  records: BlockRecord[];
  changed: BlockRecord[];
  createdId?: string;
}

/**
 * Enforces the hierarchy invariant:
 * - Only top-level blocks (parentId === null) may be 'task' with done state.
 * - Nested blocks (parentId !== null) are always clean 'note' bullets with done = false.
 */
export function enforceBlockInvariant(record: BlockRecord): BlockRecord {
  if (record.parentId !== null) {
    if (record.kind === 'note' && !record.done) return record;
    return { ...record, kind: 'note', done: false };
  }
  if (record.kind !== 'task' && record.done) {
    return { ...record, done: false };
  }
  return record;
}

export function createBlockRecord(
  partial: Partial<BlockRecord> & Pick<BlockRecord, 'space' | 'dateKey' | 'sortKey'>
): BlockRecord {
  const parentId = partial.parentId ?? null;
  const kind: BlockKind = parentId === null ? (partial.kind ?? 'task') : 'note';
  const done = parentId === null && kind === 'task' ? (partial.done ?? false) : false;
  return {
    id: partial.id ?? createUlid(),
    space: partial.space,
    dateKey: partial.dateKey,
    parentId,
    sortKey: partial.sortKey,
    kind,
    done,
    collapsed: partial.collapsed ?? false,
    content: partial.content ?? '',
    updatedAt: partial.updatedAt ?? Date.now(),
    deletedAt: partial.deletedAt ?? null,
    baseRev: partial.baseRev ?? 0,
  };
}

function getLiveSiblings(records: BlockRecord[], parentId: string | null): BlockRecord[] {
  return records
    .filter((r) => r.deletedAt === null && r.parentId === parentId)
    .sort(compareRecords);
}

/**
 * Assigns sortKeys to `items` being placed at `insertIdx` within `existingSiblings`.
 * Falls back to rebalancing the sibling group if adjacent keys collide.
 */
function placeItemsInSiblings(
  existingSiblings: BlockRecord[],
  insertIdx: number,
  items: BlockRecord[],
  now: number
): { placedItems: BlockRecord[]; rebalancedSiblings: BlockRecord[] } {
  if (items.length === 0) {
    return { placedItems: [], rebalancedSiblings: [] };
  }
  const prevKey = insertIdx > 0 ? existingSiblings[insertIdx - 1].sortKey : null;
  const nextKey =
    insertIdx < existingSiblings.length ? existingSiblings[insertIdx].sortKey : null;

  const keys = tryNKeysBetween(prevKey, nextKey, items.length);
  if (keys !== null) {
    return {
      placedItems: items.map((item, idx) => ({
        ...item,
        sortKey: keys[idx],
        updatedAt: now,
      })),
      rebalancedSiblings: [],
    };
  }

  // Fallback: rebalance entire sibling list cleanly
  const combined = [
    ...existingSiblings.slice(0, insertIdx),
    ...items,
    ...existingSiblings.slice(insertIdx),
  ];
  const freshKeys = generateFreshKeys(combined.length);
  const itemIds = new Set(items.map((x) => x.id));
  const placedItems: BlockRecord[] = [];
  const rebalancedSiblings: BlockRecord[] = [];

  combined.forEach((rec, idx) => {
    const updated = { ...rec, sortKey: freshKeys[idx], updatedAt: now };
    if (itemIds.has(rec.id)) {
      placedItems.push(updated);
    } else if (rec.sortKey !== freshKeys[idx]) {
      rebalancedSiblings.push(updated);
    }
  });

  return { placedItems, rebalancedSiblings };
}

function applyChangedToList(
  records: BlockRecord[],
  changed: BlockRecord[]
): BlockRecord[] {
  if (changed.length === 0) return records;
  const map = new Map(changed.map((c) => [c.id, c]));
  const seen = new Set<string>();
  const next = records.map((r) => {
    const updated = map.get(r.id);
    if (updated) {
      seen.add(r.id);
      return updated;
    }
    return r;
  });
  for (const c of changed) {
    if (!seen.has(c.id)) {
      next.push(c);
    }
  }
  return next;
}

/**
 * Builds an OutlineBlock[] tree for a single day from flat BlockRecord[].
 * Includes deterministic orphan & cycle safety nets so no live block is ever lost.
 */
export function buildTreeForDay(dayRecords: BlockRecord[]): OutlineBlock[] {
  const live = dayRecords.filter((r) => r.deletedAt === null);
  if (live.length === 0) return [];

  const byId = new Map<string, BlockRecord>();
  for (const r of live) {
    byId.set(r.id, r);
  }

  const childrenMap = new Map<string, BlockRecord[]>();
  const roots: BlockRecord[] = [];

  for (const r of live) {
    if (r.parentId === null || !byId.has(r.parentId) || r.parentId === r.id) {
      // Orphan or self-parent safety net: render at top level
      roots.push(r);
    } else {
      const list = childrenMap.get(r.parentId);
      if (list) list.push(r);
      else childrenMap.set(r.parentId, [r]);
    }
  }

  roots.sort(compareRecords);
  for (const list of childrenMap.values()) {
    list.sort(compareRecords);
  }

  const visited = new Set<string>();

  const toNode = (rec: BlockRecord, depth: number): OutlineBlock => {
    visited.add(rec.id);
    const rawChildren = childrenMap.get(rec.id) ?? [];
    const children: OutlineBlock[] = [];
    for (const child of rawChildren) {
      if (!visited.has(child.id)) {
        children.push(toNode(child, depth + 1));
      }
    }
    const kind: BlockKind = depth === 0 ? rec.kind : 'note';
    const done = depth === 0 && kind === 'task' ? rec.done : false;
    return {
      id: rec.id,
      content: rec.content,
      kind,
      done,
      collapsed: rec.collapsed,
      children,
    };
  };

  const tree: OutlineBlock[] = roots.map((r) => toNode(r, 0));

  // Cycle safety net: attach any remaining unvisited live records at top level
  const remaining = live.filter((r) => !visited.has(r.id)).sort(compareRecords);
  for (const r of remaining) {
    if (!visited.has(r.id)) {
      tree.push(toNode(r, 0));
    }
  }

  return tree;
}

export function groupRecordsByDate(
  records: BlockRecord[],
  space: SpaceId
): Record<string, OutlineBlock[]> {
  const byDate = new Map<string, BlockRecord[]>();
  for (const r of records) {
    if (r.space !== space || r.deletedAt !== null) continue;
    const list = byDate.get(r.dateKey);
    if (list) list.push(r);
    else byDate.set(r.dateKey, [r]);
  }
  const result: Record<string, OutlineBlock[]> = {};
  for (const [dateKey, dayRecords] of byDate.entries()) {
    result[dateKey] = buildTreeForDay(dayRecords);
  }
  return result;
}

// --- Flat mutations (all return next day records + exact changed records for IndexedDB/outbox) ---

export function appendTopLevelBlock(
  dayRecords: BlockRecord[],
  space: SpaceId,
  dateKey: string,
  partial?: Partial<Pick<BlockRecord, 'id' | 'content' | 'kind' | 'done' | 'collapsed'>>,
  now: number = Date.now()
): FlatMutationResult {
  const roots = getLiveSiblings(dayRecords, null);
  const draft = createBlockRecord({
    id: partial?.id,
    space,
    dateKey,
    parentId: null,
    sortKey: 'a0',
    kind: partial?.kind ?? 'task',
    done: partial?.done ?? false,
    collapsed: partial?.collapsed ?? false,
    content: partial?.content ?? '',
    updatedAt: now,
  });
  const { placedItems, rebalancedSiblings } = placeItemsInSiblings(
    roots,
    roots.length,
    [draft],
    now
  );
  const changed = [...rebalancedSiblings, ...placedItems];
  return {
    records: applyChangedToList(dayRecords, changed),
    changed,
    createdId: placedItems[0].id,
  };
}

export function toggleDoneFlat(
  dayRecords: BlockRecord[],
  blockId: string,
  now: number = Date.now()
): FlatMutationResult {
  const target = dayRecords.find((r) => r.id === blockId && r.deletedAt === null);
  if (!target || target.parentId !== null) {
    return { records: dayRecords, changed: [] };
  }
  const updated: BlockRecord = {
    ...target,
    kind: 'task',
    done: !target.done,
    updatedAt: now,
  };
  return {
    records: applyChangedToList(dayRecords, [updated]),
    changed: [updated],
  };
}

export function toggleKindFlat(
  dayRecords: BlockRecord[],
  blockId: string,
  now: number = Date.now()
): FlatMutationResult {
  const target = dayRecords.find((r) => r.id === blockId && r.deletedAt === null);
  if (!target || target.parentId !== null) {
    return { records: dayRecords, changed: [] };
  }
  const nextKind: BlockKind = target.kind === 'task' ? 'note' : 'task';
  const updated: BlockRecord = {
    ...target,
    kind: nextKind,
    done: nextKind === 'task' ? target.done : false,
    updatedAt: now,
  };
  return {
    records: applyChangedToList(dayRecords, [updated]),
    changed: [updated],
  };
}

export function toggleCollapseFlat(
  dayRecords: BlockRecord[],
  blockId: string,
  now: number = Date.now()
): FlatMutationResult {
  const target = dayRecords.find((r) => r.id === blockId && r.deletedAt === null);
  if (!target) return { records: dayRecords, changed: [] };
  const updated: BlockRecord = {
    ...target,
    collapsed: !target.collapsed,
    updatedAt: now,
  };
  return {
    records: applyChangedToList(dayRecords, [updated]),
    changed: [updated],
  };
}

export function updateContentFlat(
  dayRecords: BlockRecord[],
  blockId: string,
  content: string,
  now: number = Date.now()
): FlatMutationResult {
  const target = dayRecords.find((r) => r.id === blockId && r.deletedAt === null);
  if (!target || target.content === content) {
    return { records: dayRecords, changed: [] };
  }
  const updated: BlockRecord = {
    ...target,
    content,
    updatedAt: now,
  };
  return {
    records: applyChangedToList(dayRecords, [updated]),
    changed: [updated],
  };
}

export function enterKeyFlat(
  dayRecords: BlockRecord[],
  blockId: string,
  beforeCursor: string,
  afterCursor: string,
  now: number = Date.now()
): FlatMutationResult {
  const target = dayRecords.find((r) => r.id === blockId && r.deletedAt === null);
  if (!target) return { records: dayRecords, changed: [] };

  const changed: BlockRecord[] = [];
  let workingTarget = target;
  if (target.content !== beforeCursor) {
    workingTarget = { ...target, content: beforeCursor, updatedAt: now };
    changed.push(workingTarget);
  }

  const liveChildren = getLiveSiblings(dayRecords, target.id);
  const insertAsChild =
    liveChildren.length > 0 && !target.collapsed && afterCursor.length === 0;

  if (insertAsChild) {
    const draft = createBlockRecord({
      space: target.space,
      dateKey: target.dateKey,
      parentId: target.id,
      sortKey: 'a0',
      kind: 'note',
      done: false,
      content: afterCursor,
      updatedAt: now,
    });
    const { placedItems, rebalancedSiblings } = placeItemsInSiblings(
      liveChildren,
      0,
      [draft],
      now
    );
    const allChanged = [...changed, ...rebalancedSiblings, ...placedItems];
    return {
      records: applyChangedToList(dayRecords, allChanged),
      changed: allChanged,
      createdId: placedItems[0].id,
    };
  }

  const siblings = getLiveSiblings(dayRecords, target.parentId);
  const idx = siblings.findIndex((s) => s.id === target.id);
  const draft = createBlockRecord({
    space: target.space,
    dateKey: target.dateKey,
    parentId: target.parentId,
    sortKey: 'a0',
    kind: target.parentId === null ? 'task' : 'note',
    done: false,
    content: afterCursor,
    updatedAt: now,
  });
  const { placedItems, rebalancedSiblings } = placeItemsInSiblings(
    siblings,
    idx + 1,
    [draft],
    now
  );
  const allChanged = [...changed, ...rebalancedSiblings, ...placedItems];
  return {
    records: applyChangedToList(dayRecords, allChanged),
    changed: allChanged,
    createdId: placedItems[0].id,
  };
}

/**
 * Soft-deletes `blockId` and lifts its direct children into `blockId`'s former position.
 * Used when pressing Backspace on an empty block.
 */
export function removeBlockLiftChildrenFlat(
  dayRecords: BlockRecord[],
  blockId: string,
  now: number = Date.now()
): FlatMutationResult {
  const target = dayRecords.find((r) => r.id === blockId && r.deletedAt === null);
  if (!target) return { records: dayRecords, changed: [] };

  const deletedTarget: BlockRecord = {
    ...target,
    deletedAt: now,
    updatedAt: now,
  };

  const children = getLiveSiblings(dayRecords, target.id);
  if (children.length === 0) {
    return {
      records: applyChangedToList(dayRecords, [deletedTarget]),
      changed: [deletedTarget],
    };
  }

  const siblingsWithoutTarget = getLiveSiblings(dayRecords, target.parentId).filter(
    (s) => s.id !== target.id
  );
  const originalSiblings = getLiveSiblings(dayRecords, target.parentId);
  const targetIdx = originalSiblings.findIndex((s) => s.id === target.id);

  const liftedDrafts = children.map((child) =>
    enforceBlockInvariant({
      ...child,
      parentId: target.parentId,
      updatedAt: now,
    })
  );

  const { placedItems, rebalancedSiblings } = placeItemsInSiblings(
    siblingsWithoutTarget,
    Math.max(0, targetIdx),
    liftedDrafts,
    now
  );

  const allChanged = [deletedTarget, ...rebalancedSiblings, ...placedItems];
  return {
    records: applyChangedToList(dayRecords, allChanged),
    changed: allChanged,
  };
}

/**
 * Soft-deletes `blockId` and all of its descendants atomically.
 */
export function removeSubtreeFlat(
  dayRecords: BlockRecord[],
  blockId: string,
  now: number = Date.now()
): FlatMutationResult {
  const live = dayRecords.filter((r) => r.deletedAt === null);
  const exists = live.some((r) => r.id === blockId);
  if (!exists) return { records: dayRecords, changed: [] };

  const toDelete = new Set<string>([blockId]);
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const r of live) {
      if (r.parentId !== null && toDelete.has(r.parentId) && !toDelete.has(r.id)) {
        toDelete.add(r.id);
        expanded = true;
      }
    }
  }

  const changed: BlockRecord[] = live
    .filter((r) => toDelete.has(r.id))
    .map((r) => ({
      ...r,
      deletedAt: now,
      updatedAt: now,
    }));

  return {
    records: applyChangedToList(dayRecords, changed),
    changed,
  };
}

export function indentBlockFlat(
  dayRecords: BlockRecord[],
  blockId: string,
  now: number = Date.now()
): FlatMutationResult {
  const target = dayRecords.find((r) => r.id === blockId && r.deletedAt === null);
  if (!target) return { records: dayRecords, changed: [] };

  const siblings = getLiveSiblings(dayRecords, target.parentId);
  const idx = siblings.findIndex((s) => s.id === target.id);
  if (idx <= 0) return { records: dayRecords, changed: [] };

  const prev = siblings[idx - 1];
  const prevChildren = getLiveSiblings(dayRecords, prev.id);

  const draftTarget: BlockRecord = {
    ...target,
    parentId: prev.id,
    kind: 'note',
    done: false,
    updatedAt: now,
  };

  const { placedItems, rebalancedSiblings } = placeItemsInSiblings(
    prevChildren,
    prevChildren.length,
    [draftTarget],
    now
  );

  const changed: BlockRecord[] = [...rebalancedSiblings, ...placedItems];
  if (prev.collapsed) {
    changed.push({ ...prev, collapsed: false, updatedAt: now });
  }

  return {
    records: applyChangedToList(dayRecords, changed),
    changed,
  };
}

export function outdentBlockFlat(
  dayRecords: BlockRecord[],
  blockId: string,
  now: number = Date.now()
): FlatMutationResult {
  const target = dayRecords.find((r) => r.id === blockId && r.deletedAt === null);
  if (!target || target.parentId === null) {
    return { records: dayRecords, changed: [] };
  }

  const parent = dayRecords.find((r) => r.id === target.parentId && r.deletedAt === null);
  if (!parent) return { records: dayRecords, changed: [] };

  const parentSiblings = getLiveSiblings(dayRecords, parent.parentId);
  const parentIdx = parentSiblings.findIndex((s) => s.id === parent.id);

  const targetSiblings = getLiveSiblings(dayRecords, parent.id);
  const targetIdx = targetSiblings.findIndex((s) => s.id === target.id);
  const trailingSiblings = targetSiblings.slice(targetIdx + 1);

  const newParentId = parent.parentId;
  const liftedDraft: BlockRecord = {
    ...target,
    parentId: newParentId,
    // Promoting a block back to top level restores checkbox capability
    kind: newParentId === null ? 'task' : 'note',
    done: false,
    updatedAt: now,
  };

  const { placedItems: placedTarget, rebalancedSiblings: rebalancedParents } =
    placeItemsInSiblings(parentSiblings, parentIdx + 1, [liftedDraft], now);

  let changed: BlockRecord[] = [...rebalancedParents, ...placedTarget];

  if (trailingSiblings.length > 0) {
    const existingTargetChildren = getLiveSiblings(dayRecords, target.id);
    const trailingDrafts = trailingSiblings.map((sib) => ({
      ...sib,
      parentId: target.id,
      kind: 'note' as const,
      done: false,
      updatedAt: now,
    }));
    const { placedItems: placedTrailing, rebalancedSiblings: rebalancedChildren } =
      placeItemsInSiblings(
        existingTargetChildren,
        existingTargetChildren.length,
        trailingDrafts,
        now
      );
    changed = [...changed, ...rebalancedChildren, ...placedTrailing];
  }

  return {
    records: applyChangedToList(dayRecords, changed),
    changed,
  };
}

export function moveBlockVerticalFlat(
  dayRecords: BlockRecord[],
  blockId: string,
  direction: 'up' | 'down',
  now: number = Date.now()
): FlatMutationResult {
  const target = dayRecords.find((r) => r.id === blockId && r.deletedAt === null);
  if (!target) return { records: dayRecords, changed: [] };

  const siblings = getLiveSiblings(dayRecords, target.parentId);
  const idx = siblings.findIndex((s) => s.id === target.id);
  if (idx === -1) return { records: dayRecords, changed: [] };

  if (direction === 'up' && idx === 0) return { records: dayRecords, changed: [] };
  if (direction === 'down' && idx === siblings.length - 1) {
    return { records: dayRecords, changed: [] };
  }

  const others = siblings.filter((s) => s.id !== target.id);
  const newInsertIdx = direction === 'up' ? idx - 1 : idx + 1;

  const { placedItems, rebalancedSiblings } = placeItemsInSiblings(
    others,
    newInsertIdx,
    [target],
    now
  );

  const changed = [...rebalancedSiblings, ...placedItems];
  return {
    records: applyChangedToList(dayRecords, changed),
    changed,
  };
}

// --- Tree view query helpers (used by UI components) ---

export function flattenVisibleIds(blocks: OutlineBlock[]): string[] {
  const ids: string[] = [];
  const walk = (list: OutlineBlock[]) => {
    for (const b of list) {
      ids.push(b.id);
      if (!b.collapsed && b.children.length > 0) {
        walk(b.children);
      }
    }
  };
  walk(blocks);
  return ids;
}

export function filterBlocks(
  blocks: OutlineBlock[],
  searchQuery: string,
  activeTag: string | null
): OutlineBlock[] {
  const q = searchQuery.trim().toLowerCase();
  const tagLower = activeTag ? `#${activeTag.toLowerCase()}` : null;
  if (!q && !tagLower) return blocks;

  const matchesSelf = (b: OutlineBlock): boolean => {
    const text = b.content.toLowerCase();
    if (q && !text.includes(q)) return false;
    if (tagLower && !text.includes(tagLower)) return false;
    return true;
  };

  const result: OutlineBlock[] = [];
  for (const b of blocks) {
    const filteredChildren = filterBlocks(b.children, searchQuery, activeTag);
    if (matchesSelf(b) || filteredChildren.length > 0) {
      result.push({
        ...b,
        children: filteredChildren,
      });
    }
  }
  return result;
}

export function extractTags(blocks: OutlineBlock[]): string[] {
  const tags = new Set<string>();
  const tagRe = /#([\p{L}\p{N}_/-]+)/gu;
  const walk = (list: OutlineBlock[]) => {
    for (const b of list) {
      for (const m of b.content.matchAll(tagRe)) {
        tags.add(m[1]);
      }
      if (b.children.length > 0) walk(b.children);
    }
  };
  walk(blocks);
  return Array.from(tags);
}
