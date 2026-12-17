import { getPlatformAdapter, type PlatformAdapter } from '../platform/adapter';
import type { OutboxEntry, SyncStateSnapshot } from '../types';
import { LocalDatabase, localDb, type RemoteBlockChange } from './db';

export interface SyncResponsePayload {
  ok: boolean;
  currentRev: number;
  acceptedIds: string[];
  remoteChanges: RemoteBlockChange[];
}

export interface LoginResult {
  ok: boolean;
  error?: string;
}

type SyncListener = (snapshot: SyncStateSnapshot) => void;
type RemoteAppliedListener = () => void;

const SYNC_DEBOUNCE_MS = 6000;
const FALLBACK_POLL_MS = 180_000;
const MAX_SYNC_BATCH_SIZE = 200;
// Leave room for the sync envelope below the gateway's 5 MiB request limit.
const MAX_BATCH_BYTES = 4 * 1024 * 1024;

export function takeSyncBatch(outbox: OutboxEntry[]): OutboxEntry[] {
  const encoder = new TextEncoder();
  let bytes = 0;
  const batch: OutboxEntry[] = [];
  for (const entry of outbox) {
    if (batch.length === MAX_SYNC_BATCH_SIZE) break;
    bytes += encoder.encode(JSON.stringify(entry.record)).length + 1;
    if (batch.length && bytes > MAX_BATCH_BYTES) break;
    batch.push(entry);
  }
  return batch;
}

export type FlushOutcome = 'synced' | 'local' | 'offline' | 'error';

export function getDefaultServerUrl(): string {
  if (import.meta.env.DEV && typeof window !== 'undefined') {
    const host = window.location.hostname;
    if (host === 'localhost' || host === '127.0.0.1') {
      return window.location.origin;
    }
  }
  return 'https://outline.tqs.homes';
}

/**
 * Local-First incremental sync engine.
 * Operates cleanly in `local` mode when no server token is configured,
 * and automatically syncs against `POST /api/sync` once connected.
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
      }),
      this.adapter.onBackground(() => {
        if (this.state.connected && this.state.pendingCount > 0) {
          void this.flushNow();
        }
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

  async login(
    rawServerUrl: string,
    deviceName: string,
    password: string
  ): Promise<LoginResult> {
    const serverUrl = rawServerUrl.trim().replace(/\/+$/, '');
    const cleanDeviceName = deviceName.trim() || 'Daily-Outline-Client';
    if (!serverUrl || !password) {
      return { ok: false, error: '请填写服务器地址和口令' };
    }

    try {
      const deviceId = await this.db.ensureDeviceId();
      const resp = await fetch(`${serverUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          password,
          deviceName: cleanDeviceName,
          deviceId,
        }),
      });

      if (resp.status === 401) {
        return { ok: false, error: '口令不正确' };
      }
      if (resp.status === 429) {
        return { ok: false, error: '尝试次数过多，请稍后再试' };
      }
      if (!resp.ok) {
        return { ok: false, error: `服务器返回错误 (HTTP ${resp.status})` };
      }

      const data = (await resp.json()) as {
        ok: boolean;
        token?: string;
        deviceId?: string;
      };
      if (!data.ok || !data.token) {
        return { ok: false, error: '登录响应异常' };
      }

      await this.adapter.setAuthToken(data.token);
      await this.db.setKv('serverUrl', serverUrl);
      await this.db.setKv('deviceName', cleanDeviceName);
      if (data.deviceId) {
        await this.db.setKv('deviceId', data.deviceId);
      }

      await this.refreshLocalState();
      await this.syncNow();
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : '无法连接服务器',
      };
    }
  }

  async disconnect(): Promise<void> {
    await this.adapter.setAuthToken(null);
    this.emit({
      connected: false,
      status: 'local',
      lastError: null,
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

  async flushNow(): Promise<FlushOutcome> {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    const [serverUrl, token] = await Promise.all([
      this.db.getKv<string>('serverUrl'),
      this.adapter.getAuthToken(),
    ]);
    if (!serverUrl || !token) {
      return 'local';
    }
    if (!this.adapter.isOnline()) {
      return 'offline';
    }
    const ok = await this.syncNow();
    return ok ? 'synced' : 'error';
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
      const deviceId = await this.db.ensureDeviceId();
      const baseUrl = serverUrl.replace(/\/+$/, '');
      let totalRemoteChanges = 0;

      // Push large outboxes (e.g. bulk historical imports) in safe 200-block batches
      while (true) {
        const [sinceRev, outbox] = await Promise.all([
          this.db.getKv<number>('lastServerRev').then((v) => v ?? 0),
          this.db.getOutbox(),
        ]);

        const batch = takeSyncBatch(outbox);
        const sentQueuedAtById: Record<string, number> = {};
        const changes = batch.map((entry) => {
          sentQueuedAtById[entry.blockId] = entry.queuedAt;
          return {
            ...entry.record,
            baseRev: entry.baseRev,
          };
        });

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

        if (resp.status === 401) {
          await this.adapter.setAuthToken(null);
          const pendingCount = await this.db.getOutboxCount();
          this.emit({
            connected: false,
            pendingCount,
            status: 'error',
            lastError: '设备登录已失效，请重新连接',
          });
          return false;
        }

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

        totalRemoteChanges += data.remoteChanges?.length ?? 0;

        const remainingAfterBatch = await this.db.getOutboxCount();
        this.emit({
          connected: true,
          pendingCount: remainingAfterBatch,
          status: remainingAfterBatch > 0 ? 'syncing' : 'synced',
        });

        // Stop if we sent everything (or nothing was accepted to avoid infinite loops)
        if (
          outbox.length <= batch.length ||
          (data.acceptedIds?.length ?? 0) === 0
        ) {
          break;
        }
      }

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

      if (totalRemoteChanges > 0) {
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
