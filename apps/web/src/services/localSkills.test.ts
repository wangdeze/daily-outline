import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { createBlockRecord } from '../utils/flatTree';
import { LocalDatabase } from './db';
import { readSkill } from './localSkills';

describe('read-only desktop skills', () => {
  it('queries the saved local scope including pending changes, in outline order, without queueing reads', async () => {
    const db = new LocalDatabase('local-skills');
    const root = createBlockRecord({ space: 'work', dateKey: '2026-12-17', sortKey: 'a0', content: 'Roadmap' });
    await db.applyLocalChanges([
      { ...root, id: 'private', space: 'life' },
      { ...root, id: 'removed', deletedAt: 1 },
      { ...root, id: 'old', dateKey: '2026-12-16', done: true },
      { ...root, id: 'nested', parentId: root.id, kind: 'note', content: '周报 ![图](data:image/png;base64,AAAA)' },
      root,
    ]);
    const get = (skill: string, query: string) => readSkill(
      { id: 1, space: 'work', path: '/v1/' + skill, query },
      db.readJournalRange.bind(db)
    );
    const before = await db.getOutbox();
    expect((await get('day', 'date=2026-12-17')).body).toMatchObject({
      total: 2,
      items: [{ id: root.id, depth: 0 }, { id: 'nested', depth: 1, parentId: root.id }],
    });
    expect((await get('range', 'from=2026-12-16&to=2026-12-17&limit=1&offset=2')).body)
      .toMatchObject({ total: 3, nextOffset: null, items: [{ id: 'old' }] });
    expect((await get('tasks', '')).body).toMatchObject({ total: 1, items: [{ id: root.id }] });
    expect((await get('tasks', 'done=true')).body).toMatchObject({ total: 1, items: [{ id: 'old' }] });
    expect((await get('search', 'q=周报')).body).toMatchObject({
      total: 1, items: [{ content: '周报 ![图]([image])' }],
    });
    expect((await get('search', 'q=ROAD&limit=1')).body).toMatchObject({ total: 2, nextOffset: 1 });
    expect(await db.getOutbox()).toEqual(before);
    await db.close();
  });

  it('rejects cross-space and malformed queries before reading any blocks', async () => {
    const get = (path: string, query: string) => readSkill(
      { id: 2, space: 'work', path, query },
      async () => { throw new Error('Unexpected IndexedDB access'); }
    );
    expect((await get('/v1/skills', '')).status).toBe(200);
    expect((await get('/v1/day', 'space=life')).status).toBe(403);
    expect((await get('/v1/day', 'date=2026-02-29')).status).toBe(400);
    expect((await get('/v1/search', 'q=')).status).toBe(400);
    expect((await get('/v1/range', 'from=2026-03-10&to=2026-03-01')).status).toBe(400);
    expect((await get('/v1/tasks', 'limit=9999')).status).toBe(400);
    expect((await get('/v1/delete', 'id=all')).status).toBe(404);
  });
});
