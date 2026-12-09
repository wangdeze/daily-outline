import { getPlatformAdapter, type PlatformAdapter } from '../platform/adapter';
import type { SyncStateSnapshot } from '../types';
import { LocalDatabase, localDb, type RemoteBlockChange } from './db';

export interface SyncResponsePayload {
  ok: boolean;
  currentRev: number;
  acceptedIds: string[];
  remoteChanges: RemoteBlockChange[];
}

type SyncListener = (snapshot: SyncStateSnapshot) => void;
type RemoteAppliedListener = () => void;

const SYNC_DEBOUNCE_MS = 1500;
const FALLBACK_POLL_MS = 60_000;

/**
 * Local-First incremental sync engine.
 * Operates cleanly in `local` mode when no server token is configured (Phase 1),
 * and automatically syncs against `POST /api/sync` once connected (Phase 2+).
 */
export class SyncEngine {
  private readonly db: LocalDatabase;
  private readonly adapter: PlatformAdapter;
  private readonly listeners = new Set<SyncListener>();
  private readonly remoteAppliedListeners = new Set<RemoteAppliedListener>();

  private state: SyncStateSnapshot = {
    status: 'local',
    pendingCount: 0,
    lastSyncedAt: null,
    lastError: null,
    serverUrl: null,
    connected: false,
  };

  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private cleanupFns: Array<() => void> = [];
  private inFlight = false;
  private rerunRequested = false;

  constructor(db: LocalDatabase = localDb, adapter: PlatformAdapter = getPlatformAdapter()) {
    this.db = db;
    this.adapter = adapter;
  }

  getSnapshot(): SyncStateSnapshot {
    return this.state;
  }

  subscribe(listener: SyncListener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  onRemoteApplied(listener: RemoteAppliedListener): () => void {
    this.remoteAppliedListeners.add(listener);
    return () => {
      this.remoteAppliedListeners.delete(listener);
    };
  }

  private emit(partial: Partial<SyncStateSnapshot>): void {
    this.state = { ...this.state, ...partial };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  async start(): Promise<void> {
    await this.refreshLocalState();

    this.cleanupFns.push(
      this.adapter.onOnlineChange((online) => {
        if (online) {
          void this.syncNow();
        }
      }),
      this.adapter.onForeground(() => {
        void this.syncNow();
      })
    );

    this.pollTimer = setInterval(() => {
      if (this.state.connected && this.adapter.isOnline()) {
        void this.syncNow();
      }
    }, FALLBACK_POLL_MS);

    if (this.state.connected) {
      void this.syncNow();
    }
  }

  stop(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    for (const fn of this.cleanupFns) fn();
    this.cleanupFns = [];
  }

  async refreshLocalState(): Promise<void> {
    const [pendingCount, serverUrl, token, lastSyncedAt] = await Promise.all([
      this.db.getOutboxCount(),
      this.db.getKv<string>('serverUrl'),
      this.adapter.getAuthToken(),
      this.db.getKv<number>('lastSyncedAt'),
    ]);

    const connected = Boolean(token && serverUrl);
    this.emit({
      pendingCount,
      serverUrl: serverUrl ?? null,
      lastSyncedAt: lastSyncedAt ?? null,
      connected,
      status: !connected
        ? 'local'
        : pendingCount > 0
          ? 'pending'
          : 'synced',
    });
  }

  notifyLocalEdit(): void {
    void this.db.getOutboxCount().then((pendingCount) => {
      if (!this.state.connected) {
        this.emit({ pendingCount, status: 'local' });
        return;
      }
      this.emit({
        pendingCount,
        status: this.inFlight ? 'syncing' : 'pending',
      });
      if (this.debounceTimer) clearTimeout(this.debounceTimer);
      this.debounceTimer = setTimeout(() => {
        this.debounceTimer = null;
        void this.syncNow();
      }, SYNC_DEBOUNCE_MS);
    });
  }

  async syncNow(): Promise<boolean> {
    const [serverUrl, token] = await Promise.all([
      this.db.getKv<string>('serverUrl'),
      this.adapter.getAuthToken(),
    ]);

    if (!serverUrl || !token) {
      const pendingCount = await this.db.getOutboxCount();
      this.emit({
        connected: false,
        serverUrl: serverUrl ?? null,
        pendingCount,
        status: 'local',
        lastError: null,
      });
      return false;
    }

    if (!this.adapter.isOnline()) {
      const pendingCount = await this.db.getOutboxCount();
      this.emit({
        connected: true,
        pendingCount,
        status: pendingCount > 0 ? 'pending' : 'synced',
        lastError: '当前处于离线状态，已缓存至本地',
      });
      return false;
    }

    if (this.inFlight) {
      this.rerunRequested = true;
      return false;
    }

    this.inFlight = true;
    this.rerunRequested = false;
    this.emit({ connected: true, status: 'syncing', lastError: null });

    try {
      const [deviceId, sinceRev, outbox] = await Promise.all([
        this.db.ensureDeviceId(),
        this.db.getKv<number>('lastServerRev').then((v) => v ?? 0),
        this.db.getOutbox(),
      ]);

      const sentQueuedAtById: Record<string, number> = {};
      const changes = outbox.map((entry) => {
        sentQueuedAtById[entry.blockId] = entry.queuedAt;
        return {
          ...entry.record,
          baseRev: entry.baseRev,
        };
      });

      const baseUrl = serverUrl.replace(/\/+$/, '');
      const resp = await fetch(`${baseUrl}/api/sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          deviceId,
          sinceRev,
          changes,
        }),
      });

      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }

      const data = (await resp.json()) as SyncResponsePayload;
      if (!data.ok) {
        throw new Error('Sync rejected by server');
      }

      await this.db.applySyncResult({
        acceptedIds: data.acceptedIds ?? [],
        sentQueuedAtById,
        currentRev: data.currentRev,
        remoteChanges: data.remoteChanges ?? [],
      });

      const now = Date.now();
      await this.db.setKv('lastSyncedAt', now);
      const remaining = await this.db.getOutboxCount();

      this.emit({
        connected: true,
        pendingCount: remaining,
        lastSyncedAt: now,
        lastError: null,
        status: remaining > 0 ? 'pending' : 'synced',
      });

      if ((data.remoteChanges?.length ?? 0) > 0) {
        for (const cb of this.remoteAppliedListeners) cb();
      }
      return true;
    } catch (err) {
      const pendingCount = await this.db.getOutboxCount();
      this.emit({
        connected: true,
        pendingCount,
        status: 'error',
        lastError: err instanceof Error ? err.message : String(err),
      });
      return false;
    } finally {
      this.inFlight = false;
      if (this.rerunRequested) {
        this.rerunRequested = false;
        void this.syncNow();
      }
    }
  }
}

export const syncEngine = new SyncEngine();
