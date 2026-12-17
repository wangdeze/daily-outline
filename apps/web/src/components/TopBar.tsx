import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  BookOpen,
  Calendar,
  CalendarPlus,
  CheckSquare,
  Cloud,
  Copy,
  Download,
  Laptop,
  Minus,
  Moon,
  PenLine,
  Redo2,
  RefreshCw,
  Search,
  Settings2,
  Square,
  Sun,
  Undo2,
  X,
} from 'lucide-react';
import { getPlatformAdapter } from '../platform/adapter';
import type { SpaceId, SyncStateSnapshot } from '../types';

interface TopBarProps {
  space: SpaceId;
  onSwitchSpace: (space: SpaceId) => void;
  searchQuery: string;
  onChangeSearch: (q: string) => void;
  activeTag: string | null;
  onClearTag: () => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  syncSnapshot: SyncStateSnapshot;
  saveFeedback: string | null;
  onManualSync: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onOpenSyncSettings: () => void;
  onOpenImportExport: () => void;
  onOpenGuide: () => void;
  onOpenDownloads?: () => void;
  onOpenDesktopTools: (panel: 'capture' | 'api') => void;
  onOpenMobileCalendar: () => void;
  onJumpToday: () => void;
  onCreateEarlierDay: () => void;
}

function formatSyncTime(ts: number | null): string {
  if (!ts) return '尚未同步';
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function getSyncLabel(snapshot: SyncStateSnapshot): string {
  switch (snapshot.status) {
    case 'local':
      return '本地离线模式（IndexedDB）';
    case 'syncing':
      return '正在同步…';
    case 'pending':
      return `待同步（${snapshot.pendingCount} 条本地变更）`;
    case 'error':
      return `同步暂停（${snapshot.pendingCount} 条已离线缓存）`;
    case 'synced':
      return '已同步至家庭服务器';
  }
}

export const TopBar: React.FC<TopBarProps> = ({
  space,
  onSwitchSpace,
  searchQuery,
  onChangeSearch,
  activeTag,
  onClearTag,
  theme,
  onToggleTheme,
  syncSnapshot,
  saveFeedback,
  onManualSync,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onOpenSyncSettings,
  onOpenImportExport,
  onOpenGuide,
  onOpenDownloads,
  onOpenDesktopTools,
  onOpenMobileCalendar,
  onJumpToday,
  onCreateEarlierDay,
}) => {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const popoverWrapRef = useRef<HTMLDivElement | null>(null);
  const windowControls = getPlatformAdapter().windowControls;

  useEffect(() => {
    if (!windowControls) return;
    let active = true;
    const syncMaximized = () => {
      void windowControls.isMaximized().then((val) => {
        if (active) setIsMaximized(val);
      });
    };
    syncMaximized();
    window.addEventListener('resize', syncMaximized);
    return () => {
      active = false;
      window.removeEventListener('resize', syncMaximized);
    };
  }, [windowControls]);

  const handleTopbarMouseDown = (e: React.MouseEvent<HTMLElement>) => {
    if (!windowControls || e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (
      target?.closest('button, input, a, select, textarea, .sync-popover')
    ) {
      return;
    }
    if (e.detail === 2) {
      void windowControls.toggleMaximize().then(setIsMaximized);
      return;
    }
    void windowControls.startDragging();
  };

  useEffect(() => {
    if (!popoverOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (
        popoverWrapRef.current &&
        !popoverWrapRef.current.contains(e.target as Node)
      ) {
        setPopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [popoverOpen]);

  return (
    <header
      className={`topbar ${windowControls ? 'is-frameless' : ''}`}
      onMouseDown={handleTopbarMouseDown}
    >
      <div className="topbar-left">
        <div className="brand">
          <span className="brand-icon">
            <CheckSquare size={15} strokeWidth={2.4} />
          </span>
          <span className="brand-name">Daily Outline</span>
        </div>

        <div className="space-switcher" role="tablist" aria-label="空间切换">
          <button
            type="button"
            role="tab"
            aria-selected={space === 'work'}
            className={`space-tab ${space === 'work' ? 'active' : ''}`}
            onClick={() => onSwitchSpace('work')}
            title="工作空间 (Alt+1)"
          >
            工作
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={space === 'life'}
            className={`space-tab ${space === 'life' ? 'active' : ''}`}
            onClick={() => onSwitchSpace('life')}
            title="生活空间 (Alt+2)"
          >
            生活
          </button>
        </div>

        <div className="sync-status-wrap" ref={popoverWrapRef}>
          <button
            type="button"
            className="sync-dot-btn"
            onClick={() => setPopoverOpen((v) => !v)}
            title={getSyncLabel(syncSnapshot)}
            aria-label="同步与更多操作"
            aria-expanded={popoverOpen}
          >
            <span className={`sync-dot status-${syncSnapshot.status}`} />
          </button>

          {saveFeedback && (
            <span className="save-feedback-pill" role="status" aria-live="polite">
              {saveFeedback}
            </span>
          )}

          {popoverOpen && (
            <div className="sync-popover" role="dialog" aria-label="同步状态">
              <div className="sync-popover-title">{getSyncLabel(syncSnapshot)}</div>
              <div className="sync-popover-meta">
                <span>本地队列：{syncSnapshot.pendingCount} 条</span>
                <span>上次同步：{formatSyncTime(syncSnapshot.lastSyncedAt)}</span>
                {syncSnapshot.lastError && (
                  <span className="sync-popover-err">{syncSnapshot.lastError}</span>
                )}
              </div>
              <div className="sync-popover-actions">
                {syncSnapshot.connected && (
                  <button
                    type="button"
                    className="sync-now-btn"
                    onClick={onManualSync}
                    disabled={syncSnapshot.status === 'syncing'}
                  >
                    <RefreshCw size={12} />
                    <span>立即同步</span>
                  </button>
                )}
                <button
                  type="button"
                  className="sync-settings-btn"
                  onClick={() => {
                    setPopoverOpen(false);
                    onOpenSyncSettings();
                  }}
                >
                  <Cloud size={12} />
                  <span>{syncSnapshot.connected ? '同步设置' : '连接服务器'}</span>
                </button>
              </div>
              <div className="sync-popover-divider" />
              <div className="sync-popover-actions">
                <button
                  type="button"
                  className="sync-settings-btn"
                  onClick={() => {
                    setPopoverOpen(false);
                    onOpenImportExport();
                  }}
                >
                  <ArrowLeftRight size={12} />
                  <span>导入 / 导出</span>
                </button>
                <button
                  type="button"
                  className="sync-settings-btn"
                  onClick={() => {
                    setPopoverOpen(false);
                    onOpenGuide();
                  }}
                >
                  <BookOpen size={12} />
                  <span>使用引导</span>
                </button>
              </div>
              {windowControls && (
                <div className="sync-popover-actions">
                  <button type="button" className="sync-settings-btn" onClick={() => {
                    setPopoverOpen(false);
                    onOpenDesktopTools('capture');
                  }}>
                    <PenLine size={12} />
                    随手记
                  </button>
                  <button type="button" className="sync-settings-btn" onClick={() => {
                    setPopoverOpen(false);
                    onOpenDesktopTools('api');
                  }}>
                    <Laptop size={12} />
                    本机 API
                  </button>
                </div>
              )}
              {windowControls && (
                <div className="sync-popover-actions">
                  <button type="button" className="sync-settings-btn" onClick={() => {
                    setPopoverOpen(false);
                    window.dispatchEvent(new Event('daily-outline:close-settings'));
                  }}>
                    <Settings2 size={13} />
                    关闭设置
                  </button>
                </div>
              )}
              <div className="sync-popover-actions mobile-history-actions">
                <button
                  type="button"
                  className="sync-settings-btn"
                  onClick={onUndo}
                  disabled={!canUndo}
                >
                  <Undo2 size={14} aria-hidden="true" />
                  <span>撤销</span>
                </button>
                <button
                  type="button"
                  className="sync-settings-btn"
                  onClick={onRedo}
                  disabled={!canRedo}
                >
                  <Redo2 size={14} aria-hidden="true" />
                  <span>重做</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="topbar-center">
        <div className="search-box">
          <Search size={14} className="search-icon" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onChangeSearch(e.target.value)}
            placeholder={
              space === 'work' ? '搜索工作日志或 #标签…' : '搜索生活日志或 #标签…'
            }
            className="search-input"
          />
          {searchQuery && (
            <button
              type="button"
              className="search-clear"
              onClick={() => onChangeSearch('')}
              aria-label="清除搜索"
            >
              <X size={13} />
            </button>
          )}
        </div>

        {activeTag && (
          <button
            type="button"
            className="active-tag-chip"
            onClick={onClearTag}
            title="清除标签筛选"
          >
            <span>#{activeTag}</span>
            <X size={12} />
          </button>
        )}
      </div>

      <div className="topbar-right">
        {onOpenDownloads && (
          <button
            type="button"
            className="nav-btn download-trigger"
            onClick={onOpenDownloads}
            title="下载客户端"
            aria-label="下载客户端"
            aria-haspopup="dialog"
          >
            <Download size={15} />
            <span>下载客户端</span>
          </button>
        )}
        <button
          type="button"
          className="nav-btn icon-only mobile-cal-btn"
          onClick={onOpenMobileCalendar}
          title="月历与标签"
          aria-label="打开月历与标签"
        >
          <Calendar size={15} />
        </button>
        <button type="button" className="nav-btn today-nav" onClick={onJumpToday}>
          今天
        </button>
        <button
          type="button"
          className="nav-btn icon-only"
          onClick={onCreateEarlierDay}
          title="往前添加一天"
        >
          <CalendarPlus size={15} />
        </button>
        <button
          type="button"
          className="nav-btn icon-only"
          onClick={onToggleTheme}
          title={theme === 'light' ? '深色模式' : '浅色模式'}
          aria-label="切换主题"
        >
          {theme === 'light' ? <Moon size={15} /> : <Sun size={15} />}
        </button>

        {windowControls && (
          <div className="window-controls" aria-label="窗口控制">
            <span className="window-controls-divider" aria-hidden="true" />
            <button
              type="button"
              className="win-ctrl-btn"
              onClick={() => void windowControls.minimize()}
              title="最小化"
              aria-label="最小化"
            >
              <Minus size={14} />
            </button>
            <button
              type="button"
              className="win-ctrl-btn"
              onClick={() =>
                void windowControls.toggleMaximize().then(setIsMaximized)
              }
              title={isMaximized ? '还原窗口' : '最大化'}
              aria-label={isMaximized ? '还原窗口' : '最大化'}
            >
              {isMaximized ? <Copy size={12} /> : <Square size={12} />}
            </button>
            <button
              type="button"
              className="win-ctrl-btn win-ctrl-close"
              onClick={() => void windowControls.close()}
              title="关闭"
              aria-label="关闭"
            >
              <X size={14} />
            </button>
          </div>
        )}
      </div>
    </header>
  );
};
