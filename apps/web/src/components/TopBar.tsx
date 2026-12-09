import React, { useEffect, useRef, useState } from 'react';
import {
  Calendar,
  CalendarPlus,
  CheckSquare,
  Cloud,
  Moon,
  RefreshCw,
  Search,
  Sun,
  X,
} from 'lucide-react';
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
  onOpenSyncSettings: () => void;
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
  onOpenSyncSettings,
  onOpenMobileCalendar,
  onJumpToday,
  onCreateEarlierDay,
}) => {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const popoverWrapRef = useRef<HTMLDivElement | null>(null);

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
    <header className="topbar">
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
            aria-label="查看同步状态"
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
      </div>
    </header>
  );
};
