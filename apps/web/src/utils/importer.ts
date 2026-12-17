import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { BlockRecord, OutlineBlock, SpaceId } from '../types';
import { splitMarkdownBlocks } from './blockMarkdown';
import { createBlockRecord, groupRecordsByDate } from './flatTree';
import { splitInlineImages } from './inlineMarkdown';
import { createBlock, serializeBlocksToMarkdown } from './markdown';
import { compareRecords, generateFreshKeys, tryNKeysBetween } from './sortKey';

export type PlainTopLevelMode = 'note' | 'task-open' | 'task-done';
export type ImportConflictPolicy = 'skip-existing' | 'append';
export type ExportScope = 'all' | SpaceId;

export interface ParsedImportDay {
  dateKey: string;
  detectedSpace?: SpaceId;
  blocks: OutlineBlock[];
  sourceName: string;
}

export interface ImportBuildOptions {
  fallbackSpace: SpaceId;
  useDetectedSpace: boolean;
  conflictPolicy: ImportConflictPolicy;
  now?: number;
}

export interface ImportPlanSummary {
  recordsToInsert: BlockRecord[];
  totalSourceDays: number;
  importedDays: number;
  skippedDays: number;
  deduplicatedRoots: number;
  totalBlocksToInsert: number;
}

export interface DailyOutlineBackupV1 {
  format: 'daily-outline-backup';
  version: 1;
  exportedAt: string;
  blocks: Array<{
    id: string;
    space: SpaceId;
    dateKey: string;
    parentId: string | null;
    sortKey: string;
    kind: 'task' | 'note';
    done: boolean;
    collapsed: boolean;
    content: string;
    updatedAt: number;
  }>;
}

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

const LOGSEQ_PROP_RE = /^[a-zA-Z0-9_.-]+::\s*/;
const LOGSEQ_OPEN_RE = /^(?:TODO|DOING|LATER|NOW|WAITING)\s+(.*)$/;
const LOGSEQ_DONE_RE = /^(?:DONE|CANCELED|CANCELLED)\s+(.*)$/;
const CHECKBOX_RE = /^\[([ xX])\]\s?(.*)$/;
const TRAILING_COMMENT_RE = /\s*<!--\s*([^>]+?)\s*-->\s*$/;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function isValidYmd(y: number, m: number, d: number): boolean {
  if (y < 1970 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

export function extractDateKeyFromString(input: string): string | null {
  // 1. YYYY-MM-DD or YYYY_MM_DD
  const sepMatch = input.match(/(?:^|[^\d])(\d{4})[-_](\d{1,2})[-_](\d{1,2})(?:$|[^\d])/);
  if (sepMatch) {
    const y = Number(sepMatch[1]);
    const m = Number(sepMatch[2]);
    const d = Number(sepMatch[3]);
    if (isValidYmd(y, m, d)) return `${y}-${pad2(m)}-${pad2(d)}`;
  }

  // 2. YYYYMMDD
  const compactMatch = input.match(/(?:^|[^\d])(\d{4})(\d{2})(\d{2})(?:$|[^\d])/);
  if (compactMatch) {
    const y = Number(compactMatch[1]);
    const m = Number(compactMatch[2]);
    const d = Number(compactMatch[3]);
    if (isValidYmd(y, m, d)) return `${y}-${pad2(m)}-${pad2(d)}`;
  }

  // 3. English Logseq journal heading like "Nov 12th, 2026"
  const engMatch = input.match(
    /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/i
  );
  if (engMatch) {
    const m = MONTH_MAP[engMatch[1].toLowerCase().slice(0, 3)];
    const d = Number(engMatch[2]);
    const y = Number(engMatch[3]);
    if (m && isValidYmd(y, m, d)) return `${y}-${pad2(m)}-${pad2(d)}`;
  }

  return null;
}

export function detectSpaceFromPath(filePath: string): SpaceId | undefined {
  const normalized = filePath.replace(/\\/g, '/').toLowerCase();
  const segments = normalized.split('/').filter(Boolean);
  // Check parent directory segments only (not filename)
  for (let i = 0; i < segments.length - 1; i++) {
    if (segments[i] === 'work') return 'work';
    if (segments[i] === 'life') return 'life';
  }
  return undefined;
}

function getIndentWidth(leading: string): number {
  let width = 0;
  for (const ch of leading) {
    width += ch === '\t' ? 2 : 1;
  }
  return width;
}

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

/**
 * Parses a Markdown journal file (Daily Outline, Logseq MD/DB export, Obsidian Daily Notes)
 * into clean OutlineBlock[] respecting Daily Outline's top-level-only checkbox rule.
 */
export function parseImportedMarkdown(
  markdown: string,
  plainTopLevelMode: PlainTopLevelMode = 'note'
): OutlineBlock[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const roots: OutlineBlock[] = [];
  const stack: Array<{ indent: number; block: OutlineBlock }> = [];
  const preamble: string[] = [];
  let inLogbook = false;
  let blankLines = 0;

  const preserveRichPreamble = () => {
    const content = preamble.join('\n').trim();
    preamble.length = 0;
    const containsRichMarkdown = splitMarkdownBlocks(content).some(
      (part) => part.type === 'table' || (
        part.type === 'text' && splitInlineImages(part.text).some((inline) => inline.type === 'image')
      )
    );
    if (containsRichMarkdown) roots.push(createBlock({ content, kind: 'note' }));
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (stack.length > 0) blankLines += 1;
      else preamble.push('');
      continue;
    }
    const continuationSeparator = '\n'.repeat(blankLines + 1);
    blankLines = 0;

    if (trimmed === ':LOGBOOK:') {
      inLogbook = true;
      continue;
    }
    if (inLogbook) {
      if (trimmed === ':END:') inLogbook = false;
      continue;
    }

    // Skip top H1 date heading
    if (/^#\s+/.test(trimmed) && stack.length === 0) continue;

    // Skip Logseq property lines (e.g. `id:: ...`, `collapsed:: true`)
    if (LOGSEQ_PROP_RE.test(trimmed)) {
      if (/^collapsed::\s*true$/i.test(trimmed) && stack.length > 0) {
        stack[stack.length - 1].block.collapsed = true;
      }
      continue;
    }

    const bulletMatch = rawLine.match(/^([ \t]*)[-*+]\s+(.*)$/);
    if (!bulletMatch) {
      // Continuation line of the latest block (e.g. multiline prompt or table)
      if (stack.length > 0) {
        const lastEntry = stack[stack.length - 1];
        const continuation = stripLeadingColumns(rawLine, lastEntry.indent + 2);
        if (!LOGSEQ_PROP_RE.test(continuation.trim())) {
          lastEntry.block.content = lastEntry.block.content
            ? lastEntry.block.content + continuationSeparator + continuation
            : continuation;
        }
      } else {
        preamble.push(rawLine);
      }
      continue;
    }

    if (preamble.length > 0) preserveRichPreamble();
    const indent = getIndentWidth(bulletMatch[1]);
    let rest = bulletMatch[2];
    let collapsed = false;

    const commentMatch = rest.match(TRAILING_COMMENT_RE);
    if (commentMatch) {
      if (commentMatch[1].includes('collapsed=1')) collapsed = true;
      rest = rest.slice(0, commentMatch.index).trimEnd();
    }

    while (stack.length > 0 && stack[stack.length - 1].indent >= indent) {
      stack.pop();
    }

    const isTopLevel = stack.length === 0;
    let kind: 'task' | 'note' = 'note';
    let done = false;

    const cbMatch = rest.match(CHECKBOX_RE);
    const openMatch = !cbMatch ? rest.match(LOGSEQ_OPEN_RE) : null;
    const doneMatch = !cbMatch && !openMatch ? rest.match(LOGSEQ_DONE_RE) : null;

    if (cbMatch) {
      rest = cbMatch[2];
      if (isTopLevel) {
        kind = 'task';
        done = cbMatch[1].toLowerCase() === 'x';
      }
    } else if (openMatch) {
      rest = openMatch[1];
      if (isTopLevel) {
        kind = 'task';
        done = false;
      }
    } else if (doneMatch) {
      rest = doneMatch[1];
      if (isTopLevel) {
        kind = 'task';
        done = true;
      }
    } else if (isTopLevel) {
      if (plainTopLevelMode === 'task-open') {
        kind = 'task';
        done = false;
      } else if (plainTopLevelMode === 'task-done') {
        kind = 'task';
        done = true;
      } else {
        kind = 'note';
        done = false;
      }
    }

    const block = createBlock({
      content: rest.trimEnd(),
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
  if (preamble.length > 0) preserveRichPreamble();

  // Drop completely empty leaf blocks that carry no children
  const pruneEmpty = (list: OutlineBlock[]): OutlineBlock[] =>
    list
      .map((b) => ({ ...b, children: pruneEmpty(b.children) }))
      .filter((b) => b.content.trim().length > 0 || b.children.length > 0);

  return pruneEmpty(roots);
}

export function parseMarkdownFileToImportDay(
  fileNameOrPath: string,
  markdown: string,
  plainTopLevelMode: PlainTopLevelMode = 'note'
): ParsedImportDay | null {
  const firstHeadingLine = markdown
    .replace(/\r\n/g, '\n')
    .split('\n')
    .find((l) => l.trim().length > 0);

  const dateKey =
    extractDateKeyFromString(fileNameOrPath) ??
    (firstHeadingLine ? extractDateKeyFromString(firstHeadingLine) : null);

  if (!dateKey) return null;

  const blocks = parseImportedMarkdown(markdown, plainTopLevelMode);
  if (blocks.length === 0) return null;

  return {
    dateKey,
    detectedSpace: detectSpaceFromPath(fileNameOrPath),
    blocks,
    sourceName: fileNameOrPath,
  };
}

export function parseJsonBackup(rawText: string): ParsedImportDay[] {
  const parsed = JSON.parse(rawText) as Partial<DailyOutlineBackupV1>;
  if (
    parsed.format !== 'daily-outline-backup' ||
    parsed.version !== 1 ||
    !Array.isArray(parsed.blocks)
  ) {
    throw new Error('无效的 Daily Outline JSON 备份格式');
  }

  const normalizedRecords: BlockRecord[] = parsed.blocks
    .filter(
      (b) =>
        b &&
        typeof b.id === 'string' &&
        (b.space === 'work' || b.space === 'life') &&
        typeof b.dateKey === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(b.dateKey)
    )
    .map((b) =>
      createBlockRecord({
        id: b.id,
        space: b.space,
        dateKey: b.dateKey,
        parentId: b.parentId ?? null,
        sortKey: typeof b.sortKey === 'string' && b.sortKey ? b.sortKey : 'a0',
        kind: b.kind === 'task' ? 'task' : 'note',
        done: Boolean(b.done),
        collapsed: Boolean(b.collapsed),
        content: typeof b.content === 'string' ? b.content : '',
        updatedAt: typeof b.updatedAt === 'number' ? b.updatedAt : Date.now(),
      })
    );

  const days: ParsedImportDay[] = [];
  for (const space of ['work', 'life'] as const) {
    const grouped = groupRecordsByDate(normalizedRecords, space);
    for (const [dateKey, blocks] of Object.entries(grouped)) {
      if (blocks.length === 0) continue;
      days.push({
        dateKey,
        detectedSpace: space,
        blocks,
        sourceName: `backup.json (${space}/${dateKey})`,
      });
    }
  }
  return days.sort((a, b) => a.dateKey.localeCompare(b.dateKey));
}

export function parseZipBytesToImportDays(
  bytes: Uint8Array,
  plainTopLevelMode: PlainTopLevelMode = 'note'
): ParsedImportDay[] {
  const unzipped = unzipSync(bytes);
  const days: ParsedImportDay[] = [];

  for (const [entryPath, contentBytes] of Object.entries(unzipped)) {
    const normalized = entryPath.replace(/\\/g, '/');
    if (
      normalized.endsWith('/') ||
      normalized.includes('__MACOSX/') ||
      normalized.split('/').some((seg) => seg.startsWith('.'))
    ) {
      continue;
    }

    const lower = normalized.toLowerCase();
    if (lower.endsWith('.json')) {
      try {
        const jsonDays = parseJsonBackup(strFromU8(contentBytes));
        days.push(...jsonDays);
      } catch {
        // Ignore non-backup JSON files inside zip
      }
      continue;
    }

    if (lower.endsWith('.md') || lower.endsWith('.markdown')) {
      const md = strFromU8(contentBytes);
      const day = parseMarkdownFileToImportDay(normalized, md, plainTopLevelMode);
      if (day) days.push(day);
    }
  }

  return days.sort((a, b) => a.dateKey.localeCompare(b.dateKey));
}

function flattenSubtreeToRecords(
  nodes: OutlineBlock[],
  space: SpaceId,
  dateKey: string,
  parentId: string | null,
  sortKeys: string[],
  now: number,
  out: BlockRecord[]
): void {
  nodes.forEach((node, idx) => {
    const rec = createBlockRecord({
      space,
      dateKey,
      parentId,
      sortKey: sortKeys[idx],
      kind: parentId === null ? node.kind : 'note',
      done: parentId === null && node.kind === 'task' ? node.done : false,
      collapsed: Boolean(node.collapsed),
      content: node.content,
      updatedAt: now,
    });
    out.push(rec);

    if (node.children.length > 0) {
      const childKeys = generateFreshKeys(node.children.length);
      flattenSubtreeToRecords(
        node.children,
        space,
        dateKey,
        rec.id,
        childKeys,
        now,
        out
      );
    }
  });
}

/**
 * Computes the exact flat BlockRecord[] to insert for a batch of parsed days,
 * enforcing conflict policies (`skip-existing` or `append` with root dedup).
 */
export function buildImportPlan(
  parsedDays: ParsedImportDay[],
  existingRecords: BlockRecord[],
  options: ImportBuildOptions
): ImportPlanSummary {
  const now = options.now ?? Date.now();

  // Merge parsed entries that target the same (space, dateKey)
  const mergedByTarget = new Map<string, { space: SpaceId; dateKey: string; blocks: OutlineBlock[] }>();
  for (const day of parsedDays) {
    const targetSpace =
      options.useDetectedSpace && day.detectedSpace
        ? day.detectedSpace
        : options.fallbackSpace;
    const key = `${targetSpace}:${day.dateKey}`;
    const bucket = mergedByTarget.get(key);
    if (bucket) {
      bucket.blocks.push(...day.blocks);
    } else {
      mergedByTarget.set(key, {
        space: targetSpace,
        dateKey: day.dateKey,
        blocks: [...day.blocks],
      });
    }
  }

  const liveExistingByDay = new Map<string, BlockRecord[]>();
  for (const rec of existingRecords) {
    if (rec.deletedAt !== null) continue;
    const key = `${rec.space}:${rec.dateKey}`;
    const list = liveExistingByDay.get(key);
    if (list) list.push(rec);
    else liveExistingByDay.set(key, [rec]);
  }

  const recordsToInsert: BlockRecord[] = [];
  let importedDays = 0;
  let skippedDays = 0;
  let deduplicatedRoots = 0;

  for (const { space, dateKey, blocks } of mergedByTarget.values()) {
    const key = `${space}:${dateKey}`;
    const existingDay = liveExistingByDay.get(key) ?? [];
    const existingHasContent = existingDay.some((r) => r.content.trim().length > 0);

    if (existingHasContent && options.conflictPolicy === 'skip-existing') {
      skippedDays += 1;
      continue;
    }

    const existingRoots = existingDay
      .filter((r) => r.parentId === null)
      .sort(compareRecords);

    let rootsToImport = blocks;
    if (existingRoots.length > 0) {
      const existingRootTexts = new Set(
        existingRoots.map((r) => r.content.trim()).filter(Boolean)
      );
      rootsToImport = blocks.filter((b) => {
        const text = b.content.trim();
        if (text && existingRootTexts.has(text)) {
          deduplicatedRoots += 1;
          return false;
        }
        return true;
      });
    }

    if (rootsToImport.length === 0) {
      skippedDays += 1;
      continue;
    }

    const lastSortKey =
      existingRoots.length > 0
        ? existingRoots[existingRoots.length - 1].sortKey
        : null;
    const rootKeys =
      tryNKeysBetween(lastSortKey, null, rootsToImport.length) ??
      generateFreshKeys(rootsToImport.length);

    flattenSubtreeToRecords(
      rootsToImport,
      space,
      dateKey,
      null,
      rootKeys,
      now,
      recordsToInsert
    );
    importedDays += 1;
  }

  return {
    recordsToInsert,
    totalSourceDays: mergedByTarget.size,
    importedDays,
    skippedDays,
    deduplicatedRoots,
    totalBlocksToInsert: recordsToInsert.length,
  };
}

export function buildMarkdownZipBytes(
  allRecords: BlockRecord[],
  scope: ExportScope
): { bytes: Uint8Array; fileCount: number } {
  const spaces: SpaceId[] = scope === 'all' ? ['work', 'life'] : [scope];
  const zipEntries: Record<string, Uint8Array> = {};
  let fileCount = 0;

  for (const space of spaces) {
    const grouped = groupRecordsByDate(allRecords, space);
    const dates = Object.keys(grouped).sort();
    for (const dateKey of dates) {
      const blocks = grouped[dateKey];
      if (!blocks || blocks.length === 0) continue;
      const md = serializeBlocksToMarkdown(blocks, dateKey);
      const entryPath =
        scope === 'all' ? `${space}/${dateKey}.md` : `${dateKey}.md`;
      zipEntries[entryPath] = strToU8(md);
      fileCount += 1;
    }
  }

  return { bytes: zipSync(zipEntries, { level: 6 }), fileCount };
}

export function buildJsonBackupString(
  allRecords: BlockRecord[],
  scope: ExportScope
): { json: string; blockCount: number } {
  const live = allRecords.filter(
    (r) => r.deletedAt === null && (scope === 'all' || r.space === scope)
  );
  const payload: DailyOutlineBackupV1 = {
    format: 'daily-outline-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    blocks: live.map((r) => ({
      id: r.id,
      space: r.space,
      dateKey: r.dateKey,
      parentId: r.parentId,
      sortKey: r.sortKey,
      kind: r.kind,
      done: r.done,
      collapsed: r.collapsed,
      content: r.content,
      updatedAt: r.updatedAt,
    })),
  };
  return {
    json: JSON.stringify(payload, null, 2),
    blockCount: live.length,
  };
}
