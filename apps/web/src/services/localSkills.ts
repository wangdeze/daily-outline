import type { OutlineBlock, SpaceId, BlockRecord } from '../types';
import { getTodayKey, parseDateKey, toDateKey } from '../utils/date';
import { groupRecordsByDate } from '../utils/flatTree';
import { localDb } from './db';

export const LOCAL_API_URL = 'http://127.0.0.1:18789/v1';

const skills = [
  { name: 'day', description: '按大纲顺序读取某天的日志，默认今天', params: ['date'] },
  { name: 'range', description: '读取起止日期内的日志，含首尾两天', params: ['from', 'to'], required: ['from', 'to'] },
  { name: 'tasks', description: '列出顶层任务，默认仅未完成', params: ['from', 'to', 'done'] },
  { name: 'search', description: '按正文或标签查找匹配的块', params: ['q', 'from', 'to'], required: ['q'] },
];

export interface LocalRequest {
  id: number;
  space: SpaceId;
  path: string;
  query: string;
}

type ReadBlocks = (space: SpaceId, from?: string, to?: string) => Promise<BlockRecord[]>;

function isDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && toDateKey(parseDateKey(value)) === value;
}

function invalid(message: string) {
  return { status: 400, body: { error: message } };
}

export async function readSkill(
  { path, space, query }: LocalRequest,
  read: ReadBlocks = (s, from, to) => localDb.readJournalRange(s, from, to)
) {
  if (path === '/v1/skills') {
    return {
      status: 200,
      body: {
        space,
        method: 'GET',
        dateFormat: 'YYYY-MM-DD',
        pagination: { limit: 50, maxLimit: 200, offset: 0 },
        done: ['false', 'true', 'all'],
        skills: skills.map((skill) => ({ ...skill, path: '/v1/' + skill.name })),
      },
    };
  }
  const skill = skills.find((item) => path === '/v1/' + item.name);
  if (!skill) return { status: 404, body: { error: 'Unknown skill' } };
  const params = new URLSearchParams(query);
  const allowed = [...skill.params, 'limit', 'offset', 'space'];
  for (const key of params.keys()) {
    if (!allowed.includes(key) || params.getAll(key).length !== 1) return invalid('Invalid parameter: ' + key);
  }
  if (params.has('space') && params.get('space') !== space) {
    return { status: 403, body: { error: 'Space not enabled' } };
  }
  const from = skill.name === 'day' ? params.get('date') ?? getTodayKey() : params.get('from');
  const to = skill.name === 'day' ? from : params.get('to');
  if (skill.name === 'range' && (!from || !to)) return invalid('Both from and to are required');
  if ((from !== null && !isDate(from)) || (to !== null && !isDate(to)) || (from && to && from > to)) {
    return invalid('Invalid date range');
  }
  const q = (params.get('q') ?? '').trim().toLowerCase();
  if (skill.name === 'search' && (!q || q.length > 512)) return invalid('Provide q (1–512 characters)');
  const done = params.get('done') ?? 'false';
  if (!['true', 'false', 'all'].includes(done)) return invalid('Invalid task status');
  const limit = Number(params.get('limit') ?? 50);
  const offset = Number(params.get('offset') ?? 0);
  if (!Number.isInteger(limit) || limit < 1 || limit > 200 || !Number.isSafeInteger(offset) || offset < 0) {
    return invalid('Expected limit 1–200 and non-negative offset');
  }

  const records = await read(space, from ?? undefined, to ?? undefined);
  const days = groupRecordsByDate(records, space);
  const items: Array<Omit<OutlineBlock, 'children' | 'collapsed'> & { date: string; parentId: string | null; depth: number }> = [];
  let total = 0;
  function visit(date: string, blocks: OutlineBlock[], parentId: string | null, depth: number) {
    for (const block of blocks) {
      const taskMatches = block.kind === 'task' && (done === 'all' || String(block.done) === done);
      // Keep large pasted image payloads out of model context and keyword matches.
      const content = block.content.replace(/data:image\/[\w.+-]+;base64,[a-z0-9+/=]+/gi, '[image]');
      if ((skill?.name !== 'tasks' || taskMatches) && (!q || content.toLowerCase().includes(q))) {
        if (total >= offset && items.length < limit) {
          items.push({ date, id: block.id, parentId, depth, kind: block.kind, done: block.done, content });
        }
        total++;
      }
      visit(date, block.children, block.id, depth + 1);
    }
  }
  for (const date of Object.keys(days).sort().reverse()) visit(date, days[date], null, 0);
  const next = offset + items.length;
  return { status: 200, body: { space, items, total, nextOffset: next < total ? next : null } };
}
