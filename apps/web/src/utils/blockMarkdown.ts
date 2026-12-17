export type TableAlignment = 'left' | 'center' | 'right' | undefined;

export interface MarkdownTable {
  type: 'table';
  header: string[];
  alignment: TableAlignment[];
  rows: string[][];
}

export type MarkdownBlockPart =
  | { type: 'text'; text: string }
  | { type: 'literal'; text: string }
  | MarkdownTable;

const TABLE_DELIMITER_RE = /^:?-+:?$/;
const FENCE_RE = /^[ \t]*(\x60{3,}|~{3,})(.*)$/;
const OTHER_BLOCK_RE = /^[ \t]*(?:>|#{1,6}\s|[-+*]\s|\d+[.)]\s|\x60{3,}|~{3,})/;

function splitTableCells(line: string): string[] | null {
  const input = line.trim();
  const cells: string[] = [];
  let cell = '';
  let trailingPipe = false;
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    const next = input[index + 1];
    if (char === '\\' && (next === '\\' || next === '|')) {
      cell += next;
      index += 1;
      trailingPipe = false;
    } else if (char === '|') {
      cells.push(cell.trim());
      cell = '';
      trailingPipe = true;
    } else {
      cell += char;
      trailingPipe = false;
    }
  }

  if (cells.length === 0) return null;
  if (!trailingPipe) cells.push(cell.trim());
  if (input.startsWith('|')) cells.shift();
  return cells;
}

function parseTableHeader(headerLine: string, delimiterLine: string): MarkdownTable | null {
  const headerCells = splitTableCells(headerLine);
  const delimiterCells = splitTableCells(delimiterLine);
  if (!headerCells && !delimiterCells) return null;
  const header = headerCells ?? [headerLine.trim()];
  const delimiter = delimiterCells ?? [delimiterLine.trim()];
  if (
    !header.length ||
    header.every((cell) => !cell) ||
    header.length !== delimiter.length ||
    delimiter.some((cell) => !TABLE_DELIMITER_RE.test(cell))
  ) {
    return null;
  }
  return {
    type: 'table',
    header,
    alignment: delimiter.map((cell) => {
      if (cell.endsWith(':')) return cell.startsWith(':') ? 'center' : 'right';
      return cell.startsWith(':') ? 'left' : undefined;
    }),
    rows: [],
  };
}

/** Separate GFM tables from the surrounding source without changing the stored Markdown. */
export function splitMarkdownBlocks(source: string): MarkdownBlockPart[] {
  const lines = source.split(/\r?\n/);
  const parts: MarkdownBlockPart[] = [];
  let textStart = 0;

  const flushText = (end: number) => {
    if (end > textStart) {
      const text = lines.slice(textStart, end).join('\n');
      if (text) parts.push({ type: 'text', text });
    }
  };

  for (let index = 0; index < lines.length; index += 1) {
    const fence = lines[index].match(FENCE_RE)?.[1];
    if (fence) {
      flushText(index);
      const begin = index;
      while (index + 1 < lines.length) {
        const [closing, marker, suffix] = lines[++index].match(FENCE_RE) ?? [];
        if (closing && marker.startsWith(fence) && !suffix.trim()) break;
      }
      parts.push({ type: 'literal', text: lines.slice(begin, index + 1).join('\n') });
      textStart = index + 1;
      continue;
    }

    const table = index + 1 < lines.length && !OTHER_BLOCK_RE.test(lines[index])
      ? parseTableHeader(lines[index], lines[index + 1])
      : null;
    if (!table) continue;

    flushText(index);
    index += 1;
    while (index + 1 < lines.length && !OTHER_BLOCK_RE.test(lines[index + 1])) {
      const row = splitTableCells(lines[index + 1]);
      if (!row?.length) break;
      if (index + 2 < lines.length && parseTableHeader(lines[index + 1], lines[index + 2])) break;
      table.rows.push(table.header.map((_, column) => row[column] ?? ''));
      index += 1;
    }
    parts.push(table);
    textStart = index + 1;
  }

  flushText(lines.length);
  return parts;
}
