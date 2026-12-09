import type { OutlineBlock } from '../types';
import { addDays, getTodayKey } from '../utils/date';
import {
  createBlock,
  parseMarkdownToBlocks,
  serializeBlocksToMarkdown,
} from '../utils/markdown';

const LOCAL_STORAGE_KEY = 'daily-outline:journals:v2';

export type StorageBackend = 'filesystem' | 'localStorage';

export interface LoadResult {
  journals: Record<string, OutlineBlock[]>;
  backend: StorageBackend;
  storageDir?: string;
}

export function buildSeedJournals(todayKey: string = getTodayKey()): Record<string, OutlineBlock[]> {
  const yesterdayKey = addDays(todayKey, -1);

  return {
    [todayKey]: [
      createBlock({
        content: '整理本周待办与核心目标 #日常',
        kind: 'task',
        done: true,
        children: [
          createBlock({
            content: '仅最高级条目带单击勾选框，次级及以下保持简洁圆点',
            kind: 'note',
            done: false,
          }),
          createBlock({
            content: '按 Tab 缩进补充进展、纪要或提示词，Shift+Enter 可行内换行',
            kind: 'note',
            done: false,
          }),
        ],
      }),
      createBlock({
        content: '推进原型功能验证与体验微调 #项目',
        kind: 'task',
        done: false,
        children: [
          createBlock({
            content: '纪要：确认本地 Markdown 实时保存与月历定位均正常',
            kind: 'note',
            done: false,
          }),
        ],
      }),
      createBlock({
        content: '明天计划',
        kind: 'note',
        done: false,
        children: [
          createBlock({
            content: '梳理下一步多端同步方案',
            kind: 'note',
            done: false,
          }),
          createBlock({
            content: '阅读参考资料并记录要点 #阅读',
            kind: 'note',
            done: false,
          }),
        ],
      }),
    ],
    [yesterdayKey]: [
      createBlock({
        content: '完成初始页面结构搭建 #项目',
        kind: 'task',
        done: true,
        children: [
          createBlock({
            content: '验证基础大纲快捷键与浅色/深色主题切换',
            kind: 'note',
            done: false,
          }),
        ],
      }),
    ],
  };
}

function loadFromLocalStorage(): Record<string, string> {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
}

function saveToLocalStorage(dateKey: string, markdown: string): void {
  try {
    const current = loadFromLocalStorage();
    current[dateKey] = markdown;
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(current));
  } catch {
    // ignore quota errors
  }
}

export async function loadAllJournals(): Promise<LoadResult> {
  try {
    const resp = await fetch('/api/journals', { method: 'GET' });
    if (resp.ok) {
      const data = (await resp.json()) as {
        ok: boolean;
        dir?: string;
        files?: Record<string, string>;
      };
      if (data.ok && data.files) {
        const journals: Record<string, OutlineBlock[]> = {};
        for (const [dateKey, md] of Object.entries(data.files)) {
          journals[dateKey] = parseMarkdownToBlocks(md);
        }
        if (Object.keys(journals).length === 0) {
          const seeded = buildSeedJournals();
          await Promise.all(
            Object.entries(seeded).map(([dateKey, blocks]) =>
              saveJournalDay(dateKey, blocks, 'filesystem')
            )
          );
          return {
            journals: seeded,
            backend: 'filesystem',
            storageDir: data.dir,
          };
        }
        return {
          journals,
          backend: 'filesystem',
          storageDir: data.dir,
        };
      }
    }
  } catch {
    // fallback to localStorage
  }

  const stored = loadFromLocalStorage();
  if (Object.keys(stored).length > 0) {
    const journals: Record<string, OutlineBlock[]> = {};
    for (const [dateKey, md] of Object.entries(stored)) {
      journals[dateKey] = parseMarkdownToBlocks(md);
    }
    return { journals, backend: 'localStorage' };
  }

  const seeded = buildSeedJournals();
  for (const [dateKey, blocks] of Object.entries(seeded)) {
    saveToLocalStorage(dateKey, serializeBlocksToMarkdown(blocks, dateKey));
  }
  return { journals: seeded, backend: 'localStorage' };
}

export async function saveJournalDay(
  dateKey: string,
  blocks: OutlineBlock[],
  backend: StorageBackend
): Promise<boolean> {
  const markdown = serializeBlocksToMarkdown(blocks, dateKey);
  saveToLocalStorage(dateKey, markdown);

  if (backend === 'filesystem') {
    try {
      const resp = await fetch(`/api/journals/${encodeURIComponent(dateKey)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ markdown }),
      });
      return resp.ok;
    } catch {
      return false;
    }
  }
  return true;
}
