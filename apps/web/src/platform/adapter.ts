export type PlatformName = 'web' | 'capacitor' | 'tauri';

export interface PlatformAdapter {
  readonly name: PlatformName;
  getAuthToken(): Promise<string | null>;
  setAuthToken(token: string | null): Promise<void>;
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
  __TAURI_INTERNALS__?: unknown;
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

function createRuntimeAdapter(): PlatformAdapter {
  const name = detectPlatformName();
  const capPlugins =
    typeof window !== 'undefined'
      ? (window as CapacitorWindow).Capacitor?.Plugins
      : undefined;

  return {
    name,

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
