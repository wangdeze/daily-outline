import type { OutlineBlock } from '../types';

/**
 * Enforce hierarchy invariant:
 * - Only depth === 0 blocks may be 'task' (checkboxes).
 * - Any depth >= 1 block is always a plain 'note' (no checkbox, no done state).
 */
export function normalizeKinds(blocks: OutlineBlock[], depth = 0): OutlineBlock[] {
  return blocks.map((b) => {
    const nextKind = depth === 0 ? b.kind : 'note';
    const nextDone = depth === 0 && nextKind === 'task' ? b.done : false;
    return {
      ...b,
      kind: nextKind,
      done: nextDone,
      children: b.children.length > 0 ? normalizeKinds(b.children, depth + 1) : [],
    };
  });
}

export function findBlockWithDepth(
  blocks: OutlineBlock[],
  id: string,
  depth = 0
): { block: OutlineBlock; depth: number } | null {
  for (const block of blocks) {
    if (block.id === id) return { block, depth };
    const found = findBlockWithDepth(block.children, id, depth + 1);
    if (found) return found;
  }
  return null;
}

export function updateBlockById(
  blocks: OutlineBlock[],
  id: string,
  updater: (block: OutlineBlock) => OutlineBlock
): OutlineBlock[] {
  let changed = false;
  const next = blocks.map((block) => {
    if (block.id === id) {
      changed = true;
      return updater(block);
    }
    if (block.children.length > 0) {
      const nextChildren = updateBlockById(block.children, id, updater);
      if (nextChildren !== block.children) {
        changed = true;
        return { ...block, children: nextChildren };
      }
    }
    return block;
  });
  return changed ? next : blocks;
}

export function insertSiblingAfter(
  blocks: OutlineBlock[],
  targetId: string,
  newBlock: OutlineBlock
): OutlineBlock[] {
  const idx = blocks.findIndex((b) => b.id === targetId);
  if (idx !== -1) {
    const next = [...blocks];
    next.splice(idx + 1, 0, newBlock);
    return next;
  }
  return blocks.map((b) =>
    b.children.length > 0
      ? { ...b, children: insertSiblingAfter(b.children, targetId, newBlock) }
      : b
  );
}

export function insertChildAtStart(
  blocks: OutlineBlock[],
  parentId: string,
  child: OutlineBlock
): OutlineBlock[] {
  return updateBlockById(blocks, parentId, (block) => ({
    ...block,
    collapsed: false,
    children: [child, ...block.children],
  }));
}

export function removeBlockById(blocks: OutlineBlock[], targetId: string): OutlineBlock[] {
  const result: OutlineBlock[] = [];
  for (const block of blocks) {
    if (block.id === targetId) {
      if (block.children.length > 0) {
        result.push(...block.children);
      }
      continue;
    }
    result.push({
      ...block,
      children: removeBlockById(block.children, targetId),
    });
  }
  return normalizeKinds(result);
}

export function removeSubtreeById(blocks: OutlineBlock[], targetId: string): OutlineBlock[] {
  return blocks
    .filter((b) => b.id !== targetId)
    .map((b) => ({
      ...b,
      children: removeSubtreeById(b.children, targetId),
    }));
}

export function indentBlock(blocks: OutlineBlock[], targetId: string): OutlineBlock[] {
  const doIndent = (list: OutlineBlock[]): OutlineBlock[] => {
    const idx = list.findIndex((b) => b.id === targetId);
    if (idx > 0) {
      const prev = list[idx - 1];
      const target: OutlineBlock = {
        ...list[idx],
        kind: 'note',
        done: false,
      };
      const next = [...list];
      next[idx - 1] = {
        ...prev,
        collapsed: false,
        children: [...prev.children, target],
      };
      next.splice(idx, 1);
      return next;
    }
    return list.map((b) =>
      b.children.length > 0 ? { ...b, children: doIndent(b.children) } : b
    );
  };
  return normalizeKinds(doIndent(blocks));
}

export function outdentBlock(blocks: OutlineBlock[], targetId: string): OutlineBlock[] {
  const doOutdent = (list: OutlineBlock[], depth: number): OutlineBlock[] => {
    for (let i = 0; i < list.length; i++) {
      const parent = list[i];
      const childIdx = parent.children.findIndex((c) => c.id === targetId);
      if (childIdx !== -1) {
        const target = parent.children[childIdx];
        const remainingBefore = parent.children.slice(0, childIdx);
        const trailingSiblings = parent.children.slice(childIdx + 1);
        const updatedParent: OutlineBlock = {
          ...parent,
          children: remainingBefore,
        };
        // Promoting a block back to depth === 0 turns it into a checkable top-level task
        const liftedTarget: OutlineBlock = {
          ...target,
          kind: depth === 0 ? 'task' : 'note',
          done: false,
          children: [...target.children, ...trailingSiblings],
        };
        const next = [...list];
        next.splice(i, 1, updatedParent, liftedTarget);
        return next;
      }
      if (parent.children.length > 0) {
        const nextChildren = doOutdent(parent.children, depth + 1);
        if (nextChildren !== parent.children) {
          const next = [...list];
          next[i] = { ...parent, children: nextChildren };
          return next;
        }
      }
    }
    return list;
  };
  return normalizeKinds(doOutdent(blocks, 0));
}

export function moveBlockVertical(
  blocks: OutlineBlock[],
  targetId: string,
  direction: 'up' | 'down'
): OutlineBlock[] {
  const idx = blocks.findIndex((b) => b.id === targetId);
  if (idx !== -1) {
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= blocks.length) return blocks;
    const next = [...blocks];
    [next[idx], next[swapIdx]] = [next[swapIdx], next[idx]];
    return next;
  }
  return blocks.map((b) =>
    b.children.length > 0
      ? { ...b, children: moveBlockVertical(b.children, targetId, direction) }
      : b
  );
}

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
