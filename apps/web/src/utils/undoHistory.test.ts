import { describe, expect, it } from 'vitest';
import {
  appendTopLevelBlock,
  removeSubtreeFlat,
  toggleDoneFlat,
  updateContentFlat,
} from './flatTree';
import {
  applyRedo,
  applyUndo,
  createEmptyHistory,
  pushUndoEntry,
} from './undoHistory';

describe('undoHistory (space-scoped block undo/redo)', () => {
  it('coalesces rapid typing on the same block and undoes/redoes cleanly', () => {
    let history = createEmptyHistory();
    const step1 = appendTopLevelBlock([], 'work', '2026-12-10', { content: '' }, 1000);
    const id = step1.createdId!;
    history = pushUndoEntry(history, [], step1.changed, {
      focusBefore: null,
      focusAfter: id,
      now: 1000,
    });

    // Rapid typing within 800ms should coalesce into 1 step
    const type1 = updateContentFlat(step1.records, id, '你', 1100);
    history = pushUndoEntry(history, step1.records, type1.changed, {
      coalesceKey: `content:${id}`,
      focusBefore: id,
      focusAfter: id,
      now: 1100,
    });

    const type2 = updateContentFlat(type1.records, id, '你好世界', 1350);
    history = pushUndoEntry(history, type1.records, type2.changed, {
      coalesceKey: `content:${id}`,
      focusBefore: id,
      focusAfter: id,
      now: 1350,
    });

    expect(history.past).toHaveLength(2); // 1 append + 1 coalesced typing step

    // First undo reverts entire typing burst back to ''
    const u1 = applyUndo(history, type2.records, 2000)!;
    expect(u1.nextAll[0].content).toBe('');
    expect(u1.recordsToApply[0].updatedAt).toBe(2000);

    // Second undo soft-deletes the newly created block
    const u2 = applyUndo(u1.history, u1.nextAll, 2100)!;
    expect(u2.nextAll[0].deletedAt).toBe(2100);

    // Redo restores creation, then restores typed text
    const r1 = applyRedo(u2.history, u2.nextAll, 2200)!;
    expect(r1.nextAll[0].deletedAt).toBeNull();
    expect(r1.nextAll[0].content).toBe('');

    const r2 = applyRedo(r1.history, r1.nextAll, 2300)!;
    expect(r2.nextAll[0].content).toBe('你好世界');
    expect(r2.recordsToApply[0].updatedAt).toBe(2300);
  });

  it('resurrects soft-deleted blocks with fresh updatedAt on undo', () => {
    let history = createEmptyHistory();
    const created = appendTopLevelBlock(
      [],
      'work',
      '2026-12-10',
      { content: '重要待办', kind: 'task', done: false },
      1000
    );
    const id = created.createdId!;

    const toggled = toggleDoneFlat(created.records, id, 1500);
    history = pushUndoEntry(history, created.records, toggled.changed, {
      focusBefore: id,
      focusAfter: id,
      now: 1500,
    });

    const deleted = removeSubtreeFlat(toggled.records, id, 2000);
    history = pushUndoEntry(history, toggled.records, deleted.changed, {
      focusBefore: id,
      focusAfter: null,
      now: 2000,
    });

    expect(deleted.records[0].deletedAt).toBe(2000);

    // Undo deletion -> resurrected and still done=true
    const u1 = applyUndo(history, deleted.records, 3000)!;
    expect(u1.nextAll[0].deletedAt).toBeNull();
    expect(u1.nextAll[0].done).toBe(true);
    expect(u1.nextAll[0].updatedAt).toBe(3000);
    expect(u1.focusId).toBe(id);

    // Undo toggle -> done=false
    const u2 = applyUndo(u1.history, u1.nextAll, 3500)!;
    expect(u2.nextAll[0].done).toBe(false);
  });
});
