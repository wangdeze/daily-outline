import type { OutlineBlock } from '../types';
import { createUlid } from './id';

export function createBlock(partial?: Partial<OutlineBlock>): OutlineBlock {
  return {
    id: partial?.id ?? createUlid(),
    content: partial?.content ?? '',
    kind: partial?.kind ?? 'task',
    done: partial?.done ?? false,
    collapsed: partial?.collapsed ?? false,
    children: partial?.children ?? [],
  };
}

const TRAILING_COMMENT_RE = /\s*<!--\s*([^>]+?)\s*-->\s*$/;

function stripLeadingColumns(line: string, cols: number): string {
  let removed = 0;
  let i = 0;
  while (i < line.length && removed < cols) {
    if (line[i] === ' ') {
      removed += 1;
      i += 1;
    } else if (line[i] === '\t') {
      removed += 2;
      i += 1;
    } else {
      break;
    }
  }
  return line.slice(i);
}

function getIndentWidth(leading: string): number {
  let width = 0;
  for (const ch of leading) {
    width += ch === '\t' ? 2 : 1;
  }
  return width;
}

export function parseMarkdownToBlocks(markdown: string): OutlineBlock[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const roots: OutlineBlock[] = [];
  const stack: Array<{ indent: number; block: OutlineBlock }> = [];

  for (const line of lines) {
    if (!line.trim()) continue;
    if (/^#\s+/.test(line.trim())) continue;

    const match = line.match(/^([ \t]*)[-*+]\s+(.*)$/);
    if (!match) {
      if (stack.length > 0) {
        const lastEntry = stack[stack.length - 1];
        const continuation = stripLeadingColumns(line, lastEntry.indent + 2);
        lastEntry.block.content = lastEntry.block.content
          ? `${lastEntry.block.content}\n${continuation}`
          : continuation;
      }
      continue;
    }

    const indent = getIndentWidth(match[1]);
    let rest = match[2];

    let collapsed = false;
    const commentMatch = rest.match(TRAILING_COMMENT_RE);
    if (commentMatch) {
      if (commentMatch[1].includes('collapsed=1')) {
        collapsed = true;
      }
      rest = rest.slice(0, commentMatch.index).trimEnd();
    }

    while (stack.length > 0 && stack[stack.length - 1].indent >= indent) {
      stack.pop();
    }

    const isTopLevel = stack.length === 0;
    let kind: 'task' | 'note' = isTopLevel ? 'task' : 'note';
    let done = false;

    const checkboxMatch = rest.match(/^\[([ xX])\]\s?(.*)$/);
    if (checkboxMatch) {
      rest = checkboxMatch[2];
      if (isTopLevel) {
        kind = 'task';
        done = checkboxMatch[1].toLowerCase() === 'x';
      } else {
        kind = 'note';
        done = false;
      }
    } else if (isTopLevel) {
      kind = 'note';
      done = false;
    }

    const block = createBlock({
      content: rest,
      kind,
      done,
      collapsed,
      children: [],
    });

    if (isTopLevel) {
      roots.push(block);
    } else {
      stack[stack.length - 1].block.children.push(block);
    }
    stack.push({ indent, block });
  }

  return roots;
}

function serializeNodes(
  blocks: OutlineBlock[],
  depth: number,
  out: string[],
  includeCollapsedComments: boolean
): void {
  const indent = '  '.repeat(depth);
  for (const block of blocks) {
    const isTopTask = depth === 0 && block.kind === 'task';
    const prefix = isTopTask ? (block.done ? '- [x] ' : '- [ ] ') : '- ';
    const collapsedSuffix =
      includeCollapsedComments && block.collapsed && block.children.length > 0
        ? ' <!-- collapsed=1 -->'
        : '';
    const contentLines = block.content.split('\n');
    out.push(`${indent}${prefix}${contentLines[0]}${collapsedSuffix}`);
    for (let i = 1; i < contentLines.length; i++) {
      out.push(`${indent}  ${contentLines[i]}`);
    }
    if (block.children.length > 0) {
      serializeNodes(block.children, depth + 1, out, includeCollapsedComments);
    }
  }
}

/**
 * Exports clean Markdown without HTML comments by default (AI-friendly & readable).
 */
export function serializeBlocksToMarkdown(
  blocks: OutlineBlock[],
  dateKey?: string,
  options?: { includeCollapsedComments?: boolean }
): string {
  const lines: string[] = [];
  if (dateKey) {
    lines.push(`# ${dateKey}`, '');
  }
  serializeNodes(blocks, 0, lines, options?.includeCollapsedComments ?? false);
  return `${lines.join('\n')}\n`;
}
