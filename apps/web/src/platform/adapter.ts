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

export const webPlatformAdapter: PlatformAdapter = {
  name: 'web',

  async getAuthToken(): Promise<string | null> {
    try {
      return localStorage.getItem(TOKEN_STORAGE_KEY);
    } catch {
      return null;
    }
  },

  async setAuthToken(token: string | null): Promise<void> {
    try {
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
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  },

  onForeground(cb: () => void): () => void {
    if (typeof document === 'undefined') return () => {};
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        cb();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  },

  onBackground(cb: () => void): () => void {
    if (typeof document === 'undefined' || typeof window === 'undefined') {
      return () => {};
    }
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        cb();
      }
    };
    const handlePageHide = () => cb();
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
    };
  },
};

let activeAdapter: PlatformAdapter = webPlatformAdapter;

export function getPlatformAdapter(): PlatformAdapter {
  return activeAdapter;
}

export function setPlatformAdapter(adapter: PlatformAdapter): void {
  activeAdapter = adapter;
}
