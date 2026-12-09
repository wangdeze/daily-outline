import React from 'react';
import {
  CalendarPlus,
  CheckSquare,
  Moon,
  Search,
  Sun,
  X,
} from 'lucide-react';
import type { StorageBackend } from '../services/storage';

interface TopBarProps {
  searchQuery: string;
  onChangeSearch: (q: string) => void;
  activeTag: string | null;
  onClearTag: () => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  backend: StorageBackend;
  saveStatus: 'saved' | 'saving' | 'error';
  onJumpToday: () => void;
  onCreateEarlierDay: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  searchQuery,
  onChangeSearch,
  activeTag,
  onClearTag,
  theme,
  onToggleTheme,
  backend,
  saveStatus,
  onJumpToday,
  onCreateEarlierDay,
}) => {
  return (
    <header className="topbar">
      <div className="topbar-left">
        <div className="brand">
          <span className="brand-icon">
            <CheckSquare size={15} strokeWidth={2.4} />
          </span>
          <span className="brand-name">Daily Outline</span>
        </div>

        <span
          className={`sync-dot status-${saveStatus}`}
          title={
            saveStatus === 'saving'
              ? '保存中…'
              : saveStatus === 'error'
                ? '保存异常'
                : backend === 'filesystem'
                  ? '已同步至 data/journals/*.md'
                  : '已保存至浏览器本地'
          }
        />
      </div>

      <div className="topbar-center">
        <div className="search-box">
          <Search size={14} className="search-icon" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onChangeSearch(e.target.value)}
            placeholder="搜索日志或 #标签…"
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
