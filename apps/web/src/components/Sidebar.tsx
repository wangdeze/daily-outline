import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { OutlineBlock } from '../types';
import { buildMonthGrid, parseDateKey } from '../utils/date';

interface SidebarProps {
  todayKey: string;
  selectedDate: string | null;
  journals: Record<string, OutlineBlock[]>;
  allTags: Array<{ tag: string; count: number }>;
  activeTag: string | null;
  onSelectDate: (dateKey: string) => void;
  onSelectTag: (tag: string | null) => void;
}

const WEEKDAY_HEADERS = ['一', '二', '三', '四', '五', '六', '日'];

export const Sidebar: React.FC<SidebarProps> = ({
  todayKey,
  selectedDate,
  journals,
  allTags,
  activeTag,
  onSelectDate,
  onSelectTag,
}) => {
  const initialDate = parseDateKey(selectedDate ?? todayKey);
  const [viewYear, setViewYear] = useState(initialDate.getFullYear());
  const [viewMonth, setViewMonth] = useState(initialDate.getMonth());
  const lastSelected = useRef(selectedDate);

  useEffect(() => {
    const previous = lastSelected.current;
    lastSelected.current = selectedDate;
    if (!selectedDate || !previous || selectedDate === previous) return;
    const prev = parseDateKey(previous);
    // Leave a manually browsed month alone when today advances.
    if (viewYear !== prev.getFullYear() || viewMonth !== prev.getMonth()) return;
    const next = parseDateKey(selectedDate);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  }, [selectedDate, viewYear, viewMonth]);

  const cells = useMemo(() => buildMonthGrid(viewYear, viewMonth), [viewYear, viewMonth]);

  const datesWithContent = useMemo(() => {
    const set = new Set<string>();
    for (const [dateKey, blocks] of Object.entries(journals)) {
      if (blocks.some((b) => b.content.trim().length > 0)) {
        set.add(dateKey);
      }
    }
    return set;
  }, [journals]);

  const prevMonth = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  return (
    <aside className="sidebar">
      <div className="sidebar-card">
        <div className="cal-header">
          <span className="sidebar-card-title">
            {viewYear}年 {viewMonth + 1}月
          </span>
          <div className="cal-nav">
            <button type="button" onClick={prevMonth} aria-label="上个月">
              <ChevronLeft size={14} />
            </button>
            <button type="button" onClick={nextMonth} aria-label="下个月">
              <ChevronRight size={14} />
            </button>
          </div>
        </div>

        <div className="cal-weekdays">
          {WEEKDAY_HEADERS.map((w) => (
            <span key={w}>{w}</span>
          ))}
        </div>

        <div className="cal-grid">
          {cells.map((cell) => {
            const hasEntry = datesWithContent.has(cell.dateKey);
            const isToday = cell.dateKey === todayKey;
            const isSelected = cell.dateKey === selectedDate;
            return (
              <button
                key={cell.dateKey}
                type="button"
                className={`cal-cell ${cell.inMonth ? '' : 'out-month'} ${
                  isToday ? 'is-today' : ''
                } ${isSelected ? 'is-selected' : ''}`}
                onClick={() => onSelectDate(cell.dateKey)}
                title={cell.dateKey}
              >
                <span>{cell.day}</span>
                {hasEntry && <i className="cal-dot" />}
              </button>
            );
          })}
        </div>
      </div>

      {allTags.length > 0 && (
        <div className="sidebar-card">
          <div className="sidebar-card-header-row">
            <span className="sidebar-card-title">标签</span>
            {activeTag && (
              <button
                type="button"
                className="text-link-btn"
                onClick={() => onSelectTag(null)}
              >
                清除
              </button>
            )}
          </div>
          <div className="tag-cloud">
            {allTags.map(({ tag }) => (
              <button
                key={tag}
                type="button"
                className={`tag-chip ${activeTag === tag ? 'active' : ''}`}
                onClick={() => onSelectTag(activeTag === tag ? null : tag)}
              >
                #{tag}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="sidebar-hints">
        <span><kbd>Alt + 1 / 2</kbd> 工作 / 生活空间</span>
        <span><kbd>Ctrl + S</kbd> 立即保存并同步</span>
        <span><kbd>Ctrl + Z / ⇧Z</kbd> 撤销 / 重做</span>
        <span><kbd>单击方框</kbd> 切换 Done</span>
        <span><kbd>Tab / ⇧Tab</kbd> 缩进 / 升级</span>
        <span><kbd>Ctrl + .</kbd> 顶层圆点 / 方框</span>
        <span><kbd>Shift + Enter</kbd> 行内换行</span>
      </div>
    </aside>
  );
};
