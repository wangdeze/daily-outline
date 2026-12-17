import { strFromU8 } from 'fflate';

export type PlatformName = 'web' | 'capacitor' | 'tauri';

export interface DesktopWindowControls {
  minimize(): Promise<void>;
  toggleMaximize(): Promise<boolean>;
  isMaximized(): Promise<boolean>;
  close(): Promise<void>;
  startDragging(): Promise<void>;
}

export interface PlatformAdapter {
  readonly name: PlatformName;
  readonly windowControls: DesktopWindowControls | null;
  getAuthToken(): Promise<string | null>;
  setAuthToken(token: string | null): Promise<void>;
  openExternalUrl(url: string): Promise<void>;
  saveExportFile(blob: Blob, filename: string): Promise<boolean>;
  isOnline(): boolean;
  onOnlineChange(cb: (online: boolean) => void): () => void;
  onForeground(cb: () => void): () => void;
  onBackground(cb: () => void): () => void;
}

const TOKEN_STORAGE_KEY = 'daily-outline:auth-token';

interface CapacitorWindow extends Window {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    Plugins?: {
      DocumentExport?: {
        saveFile(options: {
          filename: string;
          mimeType: string;
          base64: string;
        }): Promise<{ saved: boolean }>;
      };
      Preferences?: {
        get: (opts: { key: string }) => Promise<{ value: string | null }>;
        set: (opts: { key: string; value: string }) => Promise<void>;
        remove: (opts: { key: string }) => Promise<void>;
      };
      App?: {
        addListener: (
          eventName: 'appStateChange',
          cb: (state: { isActive: boolean }) => void
        ) => Promise<{ remove: () => Promise<void> }>;
      };
      Network?: {
        addListener: (
          eventName: 'networkStatusChange',
          cb: (status: { connected: boolean }) => void
        ) => Promise<{ remove: () => Promise<void> }>;
      };
    };
  };
  __TAURI_INTERNALS__?: {
    invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
  };
}

function detectPlatformName(): PlatformName {
  if (typeof window === 'undefined') return 'web';
  const w = window as CapacitorWindow;
  if (w.Capacitor?.isNativePlatform?.()) return 'capacitor';
  if ('__TAURI_INTERNALS__' in w) return 'tauri';
  return 'web';
}

export function getDefaultDeviceName(): string {
  const platform = detectPlatformName();
  if (platform === 'capacitor') return 'Android';
  if (platform === 'tauri') {
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    if (/Windows/i.test(ua)) return 'Win-Desktop';
    if (/Linux/i.test(ua)) return 'Ubuntu-Desktop';
    return 'Desktop';
  }
  return 'Web-Client';
}

export async function invokeDesktop<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const invoke = (window as CapacitorWindow).__TAURI_INTERNALS__?.invoke;
  if (!invoke) throw new Error('桌面接口不可用');
  return (await invoke(command, args)) as T;
}

function createRuntimeAdapter(): PlatformAdapter {
  const name = detectPlatformName();
  const capPlugins =
    typeof window !== 'undefined'
      ? (window as CapacitorWindow).Capacitor?.Plugins
      : undefined;

  const windowControls: DesktopWindowControls | null =
    name === 'tauri'
      ? {
          async minimize() {
            await invokeDesktop('window_minimize').catch(() => {});
          },
          async toggleMaximize() {
            const res = await invokeDesktop<boolean>('window_toggle_maximize').catch(
              () => false
            );
            return Boolean(res);
          },
          async isMaximized() {
            const res = await invokeDesktop<boolean>('window_is_maximized').catch(
              () => false
            );
            return Boolean(res);
          },
          async close() {
            await invokeDesktop('window_close').catch(() => {});
          },
          async startDragging() {
            await invokeDesktop('window_start_dragging').catch(() => {});
          },
        }
      : null;

  return {
    name,
    windowControls,

    async getAuthToken(): Promise<string | null> {
      try {
        if (name === 'capacitor' && capPlugins?.Preferences) {
          const { value } = await capPlugins.Preferences.get({
            key: TOKEN_STORAGE_KEY,
          });
          if (value) return value;
        }
        return localStorage.getItem(TOKEN_STORAGE_KEY);
      } catch {
        return null;
      }
    },

    async setAuthToken(token: string | null): Promise<void> {
      try {
        if (name === 'capacitor' && capPlugins?.Preferences) {
          if (token === null) {
            await capPlugins.Preferences.remove({ key: TOKEN_STORAGE_KEY });
          } else {
            await capPlugins.Preferences.set({
              key: TOKEN_STORAGE_KEY,
              value: token,
            });
          }
        }
        if (token === null) {
          localStorage.removeItem(TOKEN_STORAGE_KEY);
        } else {
          localStorage.setItem(TOKEN_STORAGE_KEY, token);
        }
      } catch {
        // ignore storage quota errors
      }
    },

    async openExternalUrl(url: string): Promise<void> {
      if (typeof window === 'undefined') return;
      if (name === 'tauri') {
        const invoke = (window as CapacitorWindow).__TAURI_INTERNALS__?.invoke;
        if (invoke) {
          try {
            await invoke('open_external_url', { url });
            return;
          } catch {
            // fallback to window.open
          }
        }
      }
      window.open(url, '_blank', 'noopener,noreferrer');
    },

    async saveExportFile(blob: Blob, filename: string): Promise<boolean> {
      if (name === 'capacitor') {
        const documentExport = capPlugins?.DocumentExport;
        if (!documentExport) throw new Error('当前版本无法打开系统文件保存界面');
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const { saved } = await documentExport.saveFile({
          filename,
          mimeType: blob.type.split(';', 1)[0],
          base64: btoa(strFromU8(bytes, true)),
        });
        return saved;
      }

      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      return true;
    },

    isOnline(): boolean {
      if (typeof navigator === 'undefined') return true;
      return navigator.onLine;
    },

    onOnlineChange(cb: (online: boolean) => void): () => void {
      if (typeof window === 'undefined') return () => {};
      const handleOnline = () => cb(true);
      const handleOffline = () => cb(false);
      window.addEventListener('online', handleOnline);
      window.addEventListener('offline', handleOffline);

      let capCleanup: (() => void) | null = null;
      if (name === 'capacitor' && capPlugins?.Network) {
        void capPlugins.Network.addListener('networkStatusChange', (status) => {
          cb(status.connected);
        }).then((handle) => {
          capCleanup = () => void handle.remove();
        });
      }

      return () => {
        window.removeEventListener('online', handleOnline);
        window.removeEventListener('offline', handleOffline);
        capCleanup?.();
      };
    },

    onForeground(cb: () => void): () => void {
      if (typeof document === 'undefined') return () => {};
      const handleVisibility = () => {
        if (document.visibilityState === 'visible') cb();
      };
      document.addEventListener('visibilitychange', handleVisibility);

      let capCleanup: (() => void) | null = null;
      if (name === 'capacitor' && capPlugins?.App) {
        void capPlugins.App.addListener('appStateChange', (state) => {
          if (state.isActive) cb();
        }).then((handle) => {
          capCleanup = () => void handle.remove();
        });
      }

      return () => {
        document.removeEventListener('visibilitychange', handleVisibility);
        capCleanup?.();
      };
    },

    onBackground(cb: () => void): () => void {
      if (typeof document === 'undefined' || typeof window === 'undefined') {
        return () => {};
      }
      const handleVisibility = () => {
        if (document.visibilityState === 'hidden') cb();
      };
      const handlePageHide = () => cb();
      document.addEventListener('visibilitychange', handleVisibility);
      window.addEventListener('pagehide', handlePageHide);

      let capCleanup: (() => void) | null = null;
      if (name === 'capacitor' && capPlugins?.App) {
        void capPlugins.App.addListener('appStateChange', (state) => {
          if (!state.isActive) cb();
        }).then((handle) => {
          capCleanup = () => void handle.remove();
        });
      }

      return () => {
        document.removeEventListener('visibilitychange', handleVisibility);
        window.removeEventListener('pagehide', handlePageHide);
        capCleanup?.();
      };
    },
  };
}

let activeAdapter: PlatformAdapter = createRuntimeAdapter();

export function getPlatformAdapter(): PlatformAdapter {
  return activeAdapter;
}

export function setPlatformAdapter(adapter: PlatformAdapter): void {
  activeAdapter = adapter;
}
