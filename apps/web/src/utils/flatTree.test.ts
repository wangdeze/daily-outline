import { describe, expect, it } from 'vitest';
import type { BlockRecord } from '../types';
import {
  appendTopLevelBlock,
  buildTreeForDay,
  createBlockRecord,
  enterKeyFlat,
  groupRecordsByDate,
  indentBlockFlat,
  moveBlockVerticalFlat,
  outdentBlockFlat,
  removeBlockLiftChildrenFlat,
  removeSubtreeFlat,
  toggleDoneFlat,
} from './flatTree';

function makeDay(items: Array<Partial<BlockRecord> & { id: string; sortKey: string }>): BlockRecord[] {
  return items.map((item) =>
    createBlockRecord({
      space: 'work',
      dateKey: '2026-12-09',
      ...item,
    })
  );
}

describe('flat block model & outline tree operations', () => {
  it('strips checkbox when indenting below top level and restores on outdent to top', () => {
    const initial = makeDay([
      { id: 'a', sortKey: 'a0', content: 'Task A', kind: 'task', done: false },
      { id: 'b', sortKey: 'a1', content: 'Task B', kind: 'task', done: true },
    ]);

    const indented = indentBlockFlat(initial, 'b', 100);
    const tree1 = buildTreeForDay(indented.records);
    expect(tree1).toHaveLength(1);
    expect(tree1[0].children).toHaveLength(1);
    expect(tree1[0].children[0].id).toBe('b');
    expect(tree1[0].children[0].kind).toBe('note');
    expect(tree1[0].children[0].done).toBe(false);

    const outdented = outdentBlockFlat(indented.records, 'b', 200);
    const tree2 = buildTreeForDay(outdented.records);
    expect(tree2.map((x) => x.id)).toEqual(['a', 'b']);
    expect(tree2[1].kind).toBe('task');
    expect(tree2[1].done).toBe(false);
  });

  it('keeps sub-nested blocks as notes when outdenting from depth 2 to depth 1 and reparents trailing siblings', () => {
    const initial = makeDay([
      { id: 'r', sortKey: 'a0', content: 'Root', kind: 'task' },
      { id: 'c1', sortKey: 'a0', parentId: 'r', content: 'Child 1', kind: 'note' },
      { id: 'g1', sortKey: 'a0', parentId: 'c1', content: 'Grandchild 1', kind: 'note' },
      { id: 'g2', sortKey: 'a1', parentId: 'c1', content: 'Grandchild 2', kind: 'note' },
    ]);

    const res = outdentBlockFlat(initial, 'g1', 100);
    // g1 moves next to c1 under r, and trailing sibling g2 becomes child of g1
    expect(res.changed.map((c) => c.id).sort()).toEqual(['g1', 'g2']);

    const tree = buildTreeForDay(res.records);
    expect(tree[0].children.map((x) => x.id)).toEqual(['c1', 'g1']);
    expect(tree[0].children[1].kind).toBe('note');
    expect(tree[0].children[1].children.map((x) => x.id)).toEqual(['g2']);
  });

  it('moves sibling blocks up and down by changing only the moved block sortKey', () => {
    const initial = makeDay([
      { id: '1', sortKey: 'a0', content: 'One' },
      { id: '2', sortKey: 'a1', content: 'Two' },
      { id: '3', sortKey: 'a2', content: 'Three' },
    ]);

    const up = moveBlockVerticalFlat(initial, '2', 'up', 100);
    expect(up.changed).toHaveLength(1);
    expect(buildTreeForDay(up.records).map((x) => x.id)).toEqual(['2', '1', '3']);

    const down = moveBlockVerticalFlat(up.records, '2', 'down', 200);
    expect(buildTreeForDay(down.records).map((x) => x.id)).toEqual(['1', '2', '3']);
  });

  it('handles duplicate sortKeys gracefully by tie-breaking and rebalancing on insert', () => {
    // Simulates two offline devices appending at same position producing identical sortKey 'a0'
    const collided = makeDay([
      { id: '01AAA', sortKey: 'a0', content: 'Device A' },
      { id: '01BBB', sortKey: 'a0', content: 'Device B' },
    ]);

    expect(buildTreeForDay(collided).map((x) => x.id)).toEqual(['01AAA', '01BBB']);

    // Inserting between collided keys triggers clean rebalance without throwing
    const entered = enterKeyFlat(collided, '01AAA', 'Device A', 'Inserted', 100);
    const tree = buildTreeForDay(entered.records);
    expect(tree.map((x) => x.content)).toEqual(['Device A', 'Inserted', 'Device B']);
  });

  it('splits content on Enter and inserts child at start when expanded with children', () => {
    const initial = makeDay([
      { id: 'p', sortKey: 'a0', content: 'Parent', kind: 'task' },
      { id: 'c', sortKey: 'a0', parentId: 'p', content: 'Existing child', kind: 'note' },
    ]);

    // Enter at end of expanded parent inserts first child
    const res1 = enterKeyFlat(initial, 'p', 'Parent', '', 100);
    const tree1 = buildTreeForDay(res1.records);
    expect(tree1[0].children).toHaveLength(2);
    expect(tree1[0].children[0].id).toBe(res1.createdId);
    expect(tree1[0].children[1].id).toBe('c');

    // Enter mid-text splits into sibling
    const res2 = enterKeyFlat(initial, 'p', 'Par', 'ent', 200);
    const tree2 = buildTreeForDay(res2.records);
    expect(tree2).toHaveLength(2);
    expect(tree2[0].content).toBe('Par');
    expect(tree2[1].content).toBe('ent');
    expect(tree2[1].kind).toBe('task');
  });

  it('soft-deletes empty block while lifting children, and soft-deletes full subtree on delete', () => {
    const initial = makeDay([
      { id: 'p', sortKey: 'a0', content: '' },
      { id: 'c1', sortKey: 'a0', parentId: 'p', content: 'Child 1', kind: 'note' },
      { id: 'c2', sortKey: 'a1', parentId: 'p', content: 'Child 2', kind: 'note' },
    ]);

    const lifted = removeBlockLiftChildrenFlat(initial, 'p', 100);
    expect(lifted.records.find((r) => r.id === 'p')?.deletedAt).toBe(100);
    expect(buildTreeForDay(lifted.records).map((x) => x.id)).toEqual(['c1', 'c2']);

    const deletedTree = removeSubtreeFlat(initial, 'p', 200);
    expect(deletedTree.changed).toHaveLength(3);
    expect(buildTreeForDay(deletedTree.records)).toHaveLength(0);
  });

  it('recovers orphaned and cyclic blocks safely at top level without losing text', () => {
    const weird = makeDay([
      { id: 'orphan', sortKey: 'a0', parentId: 'deleted_parent', content: 'Orphan note' },
      { id: 'cyc1', sortKey: 'a1', parentId: 'cyc2', content: 'Cycle 1' },
      { id: 'cyc2', sortKey: 'a2', parentId: 'cyc1', content: 'Cycle 2' },
    ]);

    const tree = buildTreeForDay(weird);
    const allContents: string[] = [];
    const walk = (nodes: typeof tree) => {
      for (const n of nodes) {
        allContents.push(n.content);
        walk(n.children);
      }
    };
    walk(tree);
    expect(allContents.sort()).toEqual(['Cycle 1', 'Cycle 2', 'Orphan note']);
  });

  it('strictly isolates work and life spaces and ignores toggleDone on nested blocks', () => {
    const workRes = appendTopLevelBlock([], 'work', '2026-12-09', { content: 'Work item' }, 10);
    const lifeRes = appendTopLevelBlock([], 'life', '2026-12-09', { content: 'Life item' }, 10);
    const combined = [...workRes.records, ...lifeRes.records];

    const workMap = groupRecordsByDate(combined, 'work');
    const lifeMap = groupRecordsByDate(combined, 'life');

    expect(workMap['2026-12-09'].map((b) => b.content)).toEqual(['Work item']);
    expect(lifeMap['2026-12-09'].map((b) => b.content)).toEqual(['Life item']);

    const nested = makeDay([
      { id: 'p', sortKey: 'a0', content: 'Parent' },
      { id: 'c', sortKey: 'a0', parentId: 'p', content: 'Child', kind: 'note' },
    ]);
    const noop = toggleDoneFlat(nested, 'c', 50);
    expect(noop.changed).toHaveLength(0);
  });
});
