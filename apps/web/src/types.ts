export type SpaceId = 'work' | 'life';
export type BlockKind = 'task' | 'note';

/**
 * Flat persisted block record (IndexedDB `blocks` store & server SQLite schema).
 */
export interface BlockRecord {
  id: string;
  space: SpaceId;
  dateKey: string; // YYYY-MM-DD
  parentId: string | null; // null => top-level (depth === 0)
  sortKey: string; // Fractional indexing key among siblings
  kind: BlockKind; // Only parentId === null may be 'task'
  done: boolean; // Only parentId === null && kind === 'task' may be true
  collapsed: boolean;
  content: string;
  updatedAt: number; // Epoch ms
  deletedAt: number | null; // Non-null => soft-delete tombstone
  baseRev: number; // Last synced server_rev (0 for unsynced local blocks)
}

/**
 * Deduplicated local dirty queue entry keyed by blockId.
 */
export interface OutboxEntry {
  blockId: string;
  baseRev: number;
  record: BlockRecord;
  queuedAt: number;
}

/**
 * Rendered tree node derived from BlockRecord[] for UI and Markdown export.
 */
export interface OutlineBlock {
  id: string;
  content: string;
  kind: BlockKind;
  done: boolean;
  collapsed: boolean;
  children: OutlineBlock[];
}

export interface JournalDay {
  date: string; // YYYY-MM-DD
  blocks: OutlineBlock[];
}

export type SyncStatus = 'local' | 'synced' | 'pending' | 'syncing' | 'error';

export interface SyncStateSnapshot {
  status: SyncStatus;
  pendingCount: number;
  lastSyncedAt: number | null;
  lastError: string | null;
  serverUrl: string | null;
  connected: boolean;
}
