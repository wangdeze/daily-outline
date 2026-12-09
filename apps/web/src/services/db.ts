import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { BlockRecord, OutboxEntry, SpaceId } from '../types';
import { addDays, getTodayKey } from '../utils/date';
import { createBlockRecord } from '../utils/flatTree';
import { createUlid } from '../utils/id';
import { generateFreshKeys } from '../utils/sortKey';

const DEFAULT_DB_NAME = 'daily-outline-v1';
const DB_VERSION = 1;

interface DailyOutlineSchema extends DBSchema {
  blocks: {
    key: string;
    value: BlockRecord;
    indexes: {
      by_space: SpaceId;
      by_space_date: [SpaceId, string];
    };
  };
  outbox: {
    key: string;
    value: OutboxEntry;
  };
  kv: {
    key: string;
    value: { key: string; value: unknown };
  };
}

export interface RemoteBlockChange {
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
  deletedAt: number | null;
  serverRev: number;
}

export interface ApplySyncResultParams {
  acceptedIds: string[];
  sentQueuedAtById: Record<string, number>;
  currentRev: number;
  remoteChanges: RemoteBlockChange[];
}

export class LocalDatabase {
  private dbPromise: Promise<IDBPDatabase<DailyOutlineSchema>> | null = null;
  private readonly dbName: string;

  constructor(dbName: string = DEFAULT_DB_NAME) {
    this.dbName = dbName;
  }

  private getDb(): Promise<IDBPDatabase<DailyOutlineSchema>> {
    if (!this.dbPromise) {
      this.dbPromise = openDB<DailyOutlineSchema>(this.dbName, DB_VERSION, {
        upgrade(db) {
          if (!db.objectStoreNames.contains('blocks')) {
            const blocks = db.createObjectStore('blocks', { keyPath: 'id' });
            blocks.createIndex('by_space', 'space');
            blocks.createIndex('by_space_date', ['space', 'dateKey']);
          }
          if (!db.objectStoreNames.contains('outbox')) {
            db.createObjectStore('outbox', { keyPath: 'blockId' });
          }
          if (!db.objectStoreNames.contains('kv')) {
            db.createObjectStore('kv', { keyPath: 'key' });
          }
        },
      });
    }
    return this.dbPromise;
  }

  async close(): Promise<void> {
    if (this.dbPromise) {
      const db = await this.dbPromise;
      db.close();
      this.dbPromise = null;
    }
  }

  async getAllBlocks(space?: SpaceId): Promise<BlockRecord[]> {
    const db = await this.getDb();
    if (space) {
      return db.getAllFromIndex('blocks', 'by_space', space);
    }
    return db.getAll('blocks');
  }

  /**
   * Atomically persists changed blocks to `blocks` and queues them in `outbox`.
   * Preserves the earliest unsynced `baseRev` if the block already has a pending outbox entry.
   */
  async applyLocalChanges(
    changed: BlockRecord[],
    options?: { queueForSync?: boolean; queuedAt?: number }
  ): Promise<void> {
    if (changed.length === 0) return;
    const queueForSync = options?.queueForSync ?? true;
    const queuedAt = options?.queuedAt ?? Date.now();

    const db = await this.getDb();
    const tx = db.transaction(['blocks', 'outbox'], 'readwrite');
    const blocksStore = tx.objectStore('blocks');
    const outboxStore = tx.objectStore('outbox');

    for (const record of changed) {
      const existingBlock = await blocksStore.get(record.id);
      const authoritativeBaseRev = existingBlock
        ? existingBlock.baseRev
        : record.baseRev;
      const persisted: BlockRecord = {
        ...record,
        baseRev: authoritativeBaseRev,
      };
      await blocksStore.put(persisted);
      if (queueForSync) {
        const existingOutbox = await outboxStore.get(record.id);
        const baseRev = existingOutbox
          ? existingOutbox.baseRev
          : authoritativeBaseRev;
        await outboxStore.put({
          blockId: record.id,
          baseRev,
          record: { ...persisted, baseRev },
          queuedAt,
        });
      }
    }
    await tx.done;
  }

  async getOutbox(): Promise<OutboxEntry[]> {
    const db = await this.getDb();
    return db.getAll('outbox');
  }

  async getOutboxCount(): Promise<number> {
    const db = await this.getDb();
    return db.count('outbox');
  }

  /**
   * Atomically reconciles a successful `POST /api/sync` response.
   * Protects against in-flight edits by comparing `entry.queuedAt <= sentQueuedAt`.
   */
  async applySyncResult(params: ApplySyncResultParams): Promise<void> {
    const { acceptedIds, sentQueuedAtById, currentRev, remoteChanges } = params;
    const db = await this.getDb();
    const tx = db.transaction(['blocks', 'outbox', 'kv'], 'readwrite');
    const blocksStore = tx.objectStore('blocks');
    const outboxStore = tx.objectStore('outbox');
    const kvStore = tx.objectStore('kv');

    for (const id of acceptedIds) {
      const local = await blocksStore.get(id);
      if (local && local.baseRev < currentRev) {
        await blocksStore.put({ ...local, baseRev: currentRev });
      }
      const entry = await outboxStore.get(id);
      const sentAt = sentQueuedAtById[id] ?? 0;
      if (entry) {
        if (entry.queuedAt <= sentAt) {
          await outboxStore.delete(id);
        } else {
          // User kept typing while sync was in flight: preserve newer edit and advance baseRev
          const nextRev = Math.max(entry.baseRev, currentRev);
          await outboxStore.put({
            ...entry,
            baseRev: nextRev,
            record: { ...entry.record, baseRev: nextRev },
          });
        }
      }
    }

    for (const remote of remoteChanges) {
      const pending = await outboxStore.get(remote.id);
      if (pending) {
        // User edited this block again while sync was in flight; keep local edit and advance baseRev
        await outboxStore.put({ ...pending, baseRev: remote.serverRev });
        continue;
      }
      const record: BlockRecord = {
        id: remote.id,
        space: remote.space,
        dateKey: remote.dateKey,
        parentId: remote.parentId,
        sortKey: remote.sortKey,
        kind: remote.kind,
        done: remote.done,
        collapsed: remote.collapsed,
        content: remote.content,
        updatedAt: remote.updatedAt,
        deletedAt: remote.deletedAt,
        baseRev: remote.serverRev,
      };
      await blocksStore.put(record);
    }

    await kvStore.put({ key: 'lastServerRev', value: currentRev });
    await tx.done;
  }

  async getKv<T>(key: string): Promise<T | undefined> {
    const db = await this.getDb();
    const row = await db.get('kv', key);
    return row ? (row.value as T) : undefined;
  }

  async setKv<T>(key: string, value: T): Promise<void> {
    const db = await this.getDb();
    await db.put('kv', { key, value });
  }

  async ensureDeviceId(): Promise<string> {
    const existing = await this.getKv<string>('deviceId');
    if (existing) return existing;
    const id = `dev_${createUlid()}`;
    await this.setKv('deviceId', id);
    return id;
  }

  /**
   * Seeds initial demo blocks once for a brand-new database so both Work and Life
   * spaces are immediately clear to explore. Guarded by `kv.seeded` so clearing all
   * blocks never re-triggers seeding.
   */
  async seedIfEmpty(todayKey: string = getTodayKey()): Promise<BlockRecord[]> {
    const seeded = await this.getKv<boolean>('seeded');
    const existing = await this.getAllBlocks();
    if (seeded || existing.length > 0) {
      if (!seeded) await this.setKv('seeded', true);
      return existing;
    }

    const yesterdayKey = addDays(todayKey, -1);
    const now = Date.now();
    const records: BlockRecord[] = [];

    const addGroup = (
      space: SpaceId,
      dateKey: string,
      items: Array<{
        content: string;
        kind: 'task' | 'note';
        done?: boolean;
        children?: string[];
      }>
    ) => {
      const rootKeys = generateFreshKeys(items.length);
      items.forEach((item, idx) => {
        const parent = createBlockRecord({
          space,
          dateKey,
          parentId: null,
          sortKey: rootKeys[idx],
          kind: item.kind,
          done: item.done ?? false,
          content: item.content,
          updatedAt: now,
        });
        records.push(parent);

        if (item.children && item.children.length > 0) {
          const childKeys = generateFreshKeys(item.children.length);
          item.children.forEach((text, cIdx) => {
            records.push(
              createBlockRecord({
                space,
                dateKey,
                parentId: parent.id,
                sortKey: childKeys[cIdx],
                kind: 'note',
                done: false,
                content: text,
                updatedAt: now,
              })
            );
          });
        }
      });
    };

    addGroup('work', todayKey, [
      {
        content: '整理本周核心任务与优先级 #工作',
        kind: 'task',
        done: true,
        children: [
          '仅最高级条目带单击勾选框，次级及以下保持简洁圆点',
          '按 Alt + 1 / Alt + 2 可在工作与生活双空间间秒切',
        ],
      },
      {
        content: '推进 Daily Outline 本地离线库验证 #项目',
        kind: 'task',
        done: false,
        children: ['数据已切至 IndexedDB，刷新和断网均即时持久化'],
      },
      {
        content: '明天计划',
        kind: 'note',
        children: ['联调家庭服务器同步后端与 WireGuard 隧道'],
      },
    ]);

    addGroup('work', yesterdayKey, [
      {
        content: '确认三端升级与双空间隔离方案 #架构',
        kind: 'task',
        done: true,
        children: ['工作与生活目录及日历完全隔离，便于月度复盘'],
      },
    ]);

    addGroup('life', todayKey, [
      {
        content: '晚上散步 30 分钟 #健康',
        kind: 'task',
        done: false,
        children: ['生活空间与工作空间完全隔离，不暴露私人记录'],
      },
      {
        content: '随手记',
        kind: 'note',
        children: ['周末采购清单与阅读摘录可以放在这里 #日常'],
      },
    ]);

    await this.applyLocalChanges(records, { queueForSync: true, queuedAt: now });
    await this.setKv('seeded', true);
    return records;
  }
}

export const localDb = new LocalDatabase();
