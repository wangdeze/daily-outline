import { describe, expect, it } from 'vitest';
import {
  createBlock,
  parseMarkdownToBlocks,
  serializeBlocksToMarkdown,
} from './markdown';

describe('markdown serialization (top-level checkboxes only, clean export)', () => {
  it('keeps checkboxes only on top-level tasks and plain bullets on nested notes', () => {
    const md = [
      '# 2026-12-09',
      '',
      '- [x] 完成大纲原型简化 #核心',
      '  - 子级进度 1：移除多余统计',
      '  - 子级多行提示词第一行',
      '    子级多行提示词第二行',
      '- 明天计划',
      '  - 复核结果',
      '',
    ].join('\n');

    const blocks = parseMarkdownToBlocks(md);
    expect(blocks).toHaveLength(2);
    expect(blocks[0].kind).toBe('task');
    expect(blocks[0].done).toBe(true);
    expect(blocks[0].children).toHaveLength(2);
    expect(blocks[0].children[0].kind).toBe('note');
    expect(blocks[0].children[1].content).toBe('子级多行提示词第一行\n子级多行提示词第二行');
    expect(blocks[1].kind).toBe('note');
    expect(blocks[1].children[0].kind).toBe('note');

    const out = serializeBlocksToMarkdown(blocks, '2026-12-09');
    expect(out).toBe(md);
  });

  it('omits collapsed HTML comments by default for clean AI-readable Markdown', () => {
    const blocks = [
      createBlock({
        content: '折叠父项',
        kind: 'task',
        done: false,
        collapsed: true,
        children: [createBlock({ content: '子项', kind: 'note', done: false })],
      }),
    ];
    const cleanOut = serializeBlocksToMarkdown(blocks);
    expect(cleanOut).toBe('- [ ] 折叠父项\n  - 子项\n');
    expect(cleanOut).not.toContain('<!--');
  });

  it('normalizes any accidental nested checkboxes into clean notes on parse', () => {
    const md = '- [ ] 顶层\n  - [x] 子级误带勾选框\n';
    const blocks = parseMarkdownToBlocks(md);
    expect(blocks[0].kind).toBe('task');
    expect(blocks[0].children[0].kind).toBe('note');
    expect(blocks[0].children[0].done).toBe(false);

    const out = serializeBlocksToMarkdown(blocks);
    expect(out).toBe('- [ ] 顶层\n  - 子级误带勾选框\n');
  });
});
