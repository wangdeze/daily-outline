import { describe, expect, it } from 'vitest';
import { splitMarkdownBlocks } from './blockMarkdown';
import { parseImportedMarkdown } from './importer';

describe('Markdown tables in blocks', () => {
  it('keeps surrounding text and parses aligned columns with optional outer pipes and escaped pipes', () => {
    const source = [
      '发布说明',
      '| 模块 | 状态 | 数量 |',
      '| :--- | :---: | ---: |',
      String.raw`Web \| 安卓 | **就绪** | 3`,
      '导出 | 验证中',
      '',
      '随后核对 | 附件',
    ].join('\n');
    expect(splitMarkdownBlocks(source)).toEqual([
      { type: 'text', text: '发布说明' },
      {
        type: 'table',
        header: ['模块', '状态', '数量'],
        alignment: ['left', 'center', 'right'],
        rows: [['Web | 安卓', '**就绪**', '3'], ['导出', '验证中', '']],
      },
      { type: 'text', text: '\n随后核对 | 附件' },
    ]);
  });

  it('leaves malformed tables as text and keeps tables inside fenced code literal', () => {
    const malformed = '说明 | 状态\n| --- |\n| 名称 | 正常 |';
    expect(splitMarkdownBlocks(malformed)).toEqual([{ type: 'text', text: malformed }]);
    const fenced = ['~~~md', '| Foo | Bar |', '| --- | --- |', '~~~'].join('\n');
    expect(splitMarkdownBlocks(fenced)).toEqual([{ type: 'literal', text: fenced }]);
  });

  it('preserves Logseq bullet continuations and standalone tables in imported notes', () => {
    const table = '| 项目 | 数量 |\n| --- | ---: |\n| 安卓端 | 1 |';
    const standalone = parseImportedMarkdown('# 2026-12-17\n记录\n\n' + table + '\n\n- 下一条');
    expect(standalone.map((block) => block.content)).toEqual(['记录\n\n' + table, '下一条']);
    expect(splitMarkdownBlocks(standalone[0].content).map((part) => part.type)).toEqual(['text', 'table']);

    const logseq = parseImportedMarkdown('- 发布准备\n' + table.replace(/^/gm, '  ') + '\n\n  验收 | 待检查');
    expect(logseq[0].content).toBe('发布准备\n' + table + '\n\n验收 | 待检查');
    expect(splitMarkdownBlocks(logseq[0].content).map((part) => part.type)).toEqual([
      'text', 'table', 'text',
    ]);
  });
});
