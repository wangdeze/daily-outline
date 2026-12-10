import { describe, expect, it } from 'vitest';
import { createBlockRecord } from './flatTree';
import {
  buildImportPlan,
  buildJsonBackupString,
  buildMarkdownZipBytes,
  detectSpaceFromPath,
  extractDateKeyFromString,
  parseImportedMarkdown,
  parseJsonBackup,
  parseMarkdownFileToImportDay,
  parseZipBytesToImportDays,
} from './importer';

describe('importer & exporter', () => {
  it('extracts date keys from YYYY-MM-DD, Logseq YYYY_MM_DD, YYYYMMDD, and English headings', () => {
    expect(extractDateKeyFromString('journals/2026_11_12.md')).toBe('2026-11-12');
    expect(extractDateKeyFromString('work/2026-12-09.md')).toBe('2026-12-09');
    expect(extractDateKeyFromString('20261105.md')).toBe('2026-11-05');
    expect(extractDateKeyFromString('# Nov 12th, 2026')).toBe('2026-11-12');
    expect(extractDateKeyFromString('random-note.md')).toBeNull();
  });

  it('detects work/life space from directory paths', () => {
    expect(detectSpaceFromPath('work/2026-11-12.md')).toBe('work');
    expect(detectSpaceFromPath('backup/life/2026-11-12.md')).toBe('life');
    expect(detectSpaceFromPath('journals/2026_11_12.md')).toBeUndefined();
  });

  it('defaults plain top-level Logseq bullets to note, preserves explicit TODO/DONE, strips metadata', () => {
    const md = [
      '# Nov 12th, 2026',
      '',
      '- 排查核心模块性能问题',
      '  id:: 6732a-1111',
      '  collapsed:: true',
      '  :LOGBOOK:',
      '  CLOCK: [2026-11-12 Thu 10:00:00]',
      '  :END:',
      '  - 确认基线测试数据',
      '  - TODO 子级任务也归一化为纯圆点',
      '- TODO 整理模块迁移文档',
      '- DONE 接口对接完成',
      '- [x] 勾选框保留完成态',
      '',
    ].join('\n');

    const blocks = parseImportedMarkdown(md, 'note');
    expect(blocks).toHaveLength(4);

    // Plain top-level bullet -> note by default
    expect(blocks[0].content).toBe('排查核心模块性能问题');
    expect(blocks[0].kind).toBe('note');
    expect(blocks[0].done).toBe(false);
    expect(blocks[0].collapsed).toBe(true);
    expect(blocks[0].children).toHaveLength(2);
    expect(blocks[0].children[0].content).toBe('确认基线测试数据');
    expect(blocks[0].children[1].content).toBe('子级任务也归一化为纯圆点');
    expect(blocks[0].children[1].kind).toBe('note');

    // Explicit TODO / DONE / checkbox preserved on top-level
    expect(blocks[1]).toMatchObject({ content: '整理模块迁移文档', kind: 'task', done: false });
    expect(blocks[2]).toMatchObject({ content: '接口对接完成', kind: 'task', done: true });
    expect(blocks[3]).toMatchObject({ content: '勾选框保留完成态', kind: 'task', done: true });
  });

  it('respects skip-existing and append+dedup conflict policies', () => {
    const existing = [
      createBlockRecord({
        space: 'work',
        dateKey: '2026-11-12',
        parentId: null,
        sortKey: 'a0',
        kind: 'note',
        content: '已有记录',
      }),
    ];

    const parsedDay1 = parseMarkdownFileToImportDay(
      '2026_11_12.md',
      '- 已有记录\n- 新增记录\n',
      'note'
    )!;
    const parsedDay2 = parseMarkdownFileToImportDay(
      '2026_11_13.md',
      '- 另一天记录\n',
      'note'
    )!;

    const skipPlan = buildImportPlan([parsedDay1, parsedDay2], existing, {
      fallbackSpace: 'work',
      useDetectedSpace: true,
      conflictPolicy: 'skip-existing',
    });
    expect(skipPlan.importedDays).toBe(1);
    expect(skipPlan.skippedDays).toBe(1);
    expect(skipPlan.recordsToInsert.map((r) => r.content)).toEqual(['另一天记录']);

    const appendPlan = buildImportPlan([parsedDay1, parsedDay2], existing, {
      fallbackSpace: 'work',
      useDetectedSpace: true,
      conflictPolicy: 'append',
    });
    expect(appendPlan.importedDays).toBe(2);
    expect(appendPlan.deduplicatedRoots).toBe(1);
    expect(appendPlan.recordsToInsert.map((r) => r.content)).toEqual([
      '新增记录',
      '另一天记录',
    ]);
  });

  it('round-trips Markdown ZIP export/import and JSON backup export/import', () => {
    const r1 = createBlockRecord({
      space: 'work',
      dateKey: '2026-12-09',
      parentId: null,
      sortKey: 'a0',
      kind: 'task',
      done: true,
      content: '完成导出功能',
    });
    const r2 = createBlockRecord({
      space: 'work',
      dateKey: '2026-12-09',
      parentId: r1.id,
      sortKey: 'a0',
      kind: 'note',
      done: false,
      content: '支持 ZIP 与 JSON',
    });
    const r3 = createBlockRecord({
      space: 'life',
      dateKey: '2026-12-09',
      parentId: null,
      sortKey: 'a0',
      kind: 'note',
      done: false,
      content: '晚上散步',
    });

    const { bytes, fileCount } = buildMarkdownZipBytes([r1, r2, r3], 'all');
    expect(fileCount).toBe(2);
    const fromZip = parseZipBytesToImportDays(bytes, 'note');
    expect(fromZip).toHaveLength(2);
    expect(fromZip.find((d) => d.detectedSpace === 'work')?.blocks[0]).toMatchObject({
      content: '完成导出功能',
      kind: 'task',
      done: true,
    });
    expect(fromZip.find((d) => d.detectedSpace === 'life')?.blocks[0]).toMatchObject({
      content: '晚上散步',
      kind: 'note',
    });

    const { json, blockCount } = buildJsonBackupString([r1, r2, r3], 'all');
    expect(blockCount).toBe(3);
    const fromJson = parseJsonBackup(json);
    expect(fromJson).toHaveLength(2);
  });
});
