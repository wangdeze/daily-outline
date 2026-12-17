import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { BlockRecord, OutboxEntry, SpaceId } from '../types';
import { createUlid } from '../utils/id';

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

  async readJournalRange(space: SpaceId, from = '', to = '9999-12-31'): Promise<BlockRecord[]> {
    const db = await this.getDb();
    const range = IDBKeyRange.bound([space, from], [space, to]);
    return db.getAllFromIndex('blocks', 'by_space_date', range);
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

  // IndexedDB queues this read behind earlier writes to these stores. Do not
  // wait for the network when exiting an offline desktop client.
  async waitForLocalWrites(): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction(['blocks', 'outbox', 'kv'], 'readonly');
    await tx.objectStore('kv').get('onboardingSeen');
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
}

export const localDb = new LocalDatabase();
