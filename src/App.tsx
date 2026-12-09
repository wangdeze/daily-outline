import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { OutlineBlock } from './types';
import { addDays, getTodayKey } from './utils/date';
import { createBlock, serializeBlocksToMarkdown } from './utils/markdown';
import {
  extractTags,
  findBlockWithDepth,
  flattenVisibleIds,
  indentBlock,
  insertChildAtStart,
  insertSiblingAfter,
  moveBlockVertical,
  outdentBlock,
  removeBlockById,
  removeSubtreeById,
  updateBlockById,
} from './utils/tree';
import {
  loadAllJournals,
  saveJournalDay,
  type StorageBackend,
} from './services/storage';
import { TopBar } from './components/TopBar';
import { Sidebar } from './components/Sidebar';
import { JournalCard } from './components/JournalCard';
import type { BlockRowActions } from './components/BlockRow';

export const App: React.FC = () => {
  const todayKey = useMemo(() => getTodayKey(), []);

  const [journals, setJournals] = useState<Record<string, OutlineBlock[]>>({});
  const [loading, setLoading] = useState(true);
  const [backend, setBackend] = useState<StorageBackend>('filesystem');
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'error'>('saved');

  const [searchQuery, setSearchQuery] = useState('');
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(todayKey);
  const [focusedBlockId, setFocusedBlockId] = useState<string | null>(null);
  const [copiedDate, setCopiedDate] = useState<string | null>(null);

  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('daily-outline:theme');
    return saved === 'dark' ? 'dark' : 'light';
  });

  const saveTimersRef = useRef<Record<string, number>>({});

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('daily-outline:theme', theme);
  }, [theme]);

  useEffect(() => {
    let active = true;
    loadAllJournals().then((res) => {
      if (!active) return;
      const merged = { ...res.journals };
      if (!merged[todayKey]) merged[todayKey] = [];
      setJournals(merged);
      setBackend(res.backend);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [todayKey]);

  const scheduleSave = useCallback(
    (dateKey: string, blocks: OutlineBlock[]) => {
      setSaveStatus('saving');
      const existing = saveTimersRef.current[dateKey];
      if (existing) window.clearTimeout(existing);
      saveTimersRef.current[dateKey] = window.setTimeout(async () => {
        const ok = await saveJournalDay(dateKey, blocks, backend);
        setSaveStatus(ok ? 'saved' : 'error');
        delete saveTimersRef.current[dateKey];
      }, 240);
    },
    [backend]
  );

  const updateDay = useCallback(
    (dateKey: string, updater: (prev: OutlineBlock[]) => OutlineBlock[]) => {
      setJournals((prev) => {
        const current = prev[dateKey] ?? [];
        const nextBlocks = updater(current);
        if (nextBlocks === current) return prev;
        scheduleSave(dateKey, nextBlocks);
        return {
          ...prev,
          [dateKey]: nextBlocks,
        };
      });
    },
    [scheduleSave]
  );

  const sortedDates = useMemo(() => {
    return Object.keys(journals).sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
  }, [journals]);

  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const blocks of Object.values(journals)) {
      for (const tag of extractTags(blocks)) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
  }, [journals]);

  const scrollToDate = useCallback((dateKey: string) => {
    setSelectedDate(dateKey);
    requestAnimationFrame(() => {
      const el = document.getElementById(`journal-${dateKey}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }, []);

  const ensureAndJumpDate = useCallback(
    (dateKey: string) => {
      setJournals((prev) => {
        if (prev[dateKey]) return prev;
        const next = { ...prev, [dateKey]: [] };
        scheduleSave(dateKey, []);
        return next;
      });
      scrollToDate(dateKey);
    },
    [scheduleSave, scrollToDate]
  );

  const handleCreateEarlierDay = useCallback(() => {
    const earliest = sortedDates[sortedDates.length - 1] ?? todayKey;
    ensureAndJumpDate(addDays(earliest, -1));
  }, [sortedDates, todayKey, ensureAndJumpDate]);

  const handleAppendBlock = useCallback(
    (dateKey: string) => {
      const newBlock = createBlock({ kind: 'task', done: false, content: '' });
      updateDay(dateKey, (prev) => [...prev, newBlock]);
      setFocusedBlockId(newBlock.id);
    },
    [updateDay]
  );

  const handleCopyMarkdown = useCallback(
    async (dateKey: string) => {
      const md = serializeBlocksToMarkdown(journals[dateKey] ?? [], dateKey);
      try {
        await navigator.clipboard.writeText(md);
        setCopiedDate(dateKey);
        window.setTimeout(() => setCopiedDate((cur) => (cur === dateKey ? null : cur)), 1500);
      } catch {
        // ignore clipboard errors
      }
    },
    [journals]
  );

  const makeDayActions = useCallback(
    (dateKey: string): BlockRowActions => ({
      onToggleDone: (blockId) => {
        updateDay(dateKey, (prev) => {
          const found = findBlockWithDepth(prev, blockId);
          if (!found || found.depth !== 0) return prev;
          return updateBlockById(prev, blockId, (b) => ({
            ...b,
            kind: 'task',
            done: !b.done,
          }));
        });
      },

      onToggleKind: (blockId) => {
        updateDay(dateKey, (prev) => {
          const found = findBlockWithDepth(prev, blockId);
          if (!found || found.depth !== 0) return prev;
          return updateBlockById(prev, blockId, (b) => ({
            ...b,
            kind: b.kind === 'task' ? 'note' : 'task',
            done: b.kind === 'task' ? false : b.done,
          }));
        });
      },

      onToggleCollapse: (blockId) => {
        updateDay(dateKey, (prev) =>
          updateBlockById(prev, blockId, (b) => ({
            ...b,
            collapsed: !b.collapsed,
          }))
        );
      },

      onChangeContent: (blockId, content) => {
        updateDay(dateKey, (prev) =>
          updateBlockById(prev, blockId, (b) => ({ ...b, content }))
        );
      },

      onEnterKey: (blockId, beforeCursor, afterCursor) => {
        let createdId: string | null = null;
        updateDay(dateKey, (prev) => {
          const found = findBlockWithDepth(prev, blockId);
          if (!found) return prev;
          const { block: current, depth } = found;

          const updated = updateBlockById(prev, blockId, (b) => ({
            ...b,
            content: beforeCursor,
          }));

          const insertAsChild =
            current.children.length > 0 && !current.collapsed && afterCursor.length === 0;

          const newBlock = createBlock({
            content: afterCursor,
            kind: !insertAsChild && depth === 0 ? 'task' : 'note',
            done: false,
          });
          createdId = newBlock.id;

          return insertAsChild
            ? insertChildAtStart(updated, blockId, newBlock)
            : insertSiblingAfter(updated, blockId, newBlock);
        });
        if (createdId) setFocusedBlockId(createdId);
      },

      onBackspaceEmpty: (blockId) => {
        const dayBlocks = journals[dateKey] ?? [];
        const visible = flattenVisibleIds(dayBlocks);
        const idx = visible.indexOf(blockId);
        const prevId = idx > 0 ? visible[idx - 1] : visible[idx + 1] ?? null;
        updateDay(dateKey, (prev) => removeBlockById(prev, blockId));
        setFocusedBlockId(prevId);
      },

      onIndent: (blockId) => {
        updateDay(dateKey, (prev) => indentBlock(prev, blockId));
      },

      onOutdent: (blockId) => {
        updateDay(dateKey, (prev) => outdentBlock(prev, blockId));
      },

      onMoveVertical: (blockId, direction) => {
        updateDay(dateKey, (prev) => moveBlockVertical(prev, blockId, direction));
      },

      onFocusAdjacent: (blockId, direction) => {
        const dayBlocks = journals[dateKey] ?? [];
        const visible = flattenVisibleIds(dayBlocks);
        const idx = visible.indexOf(blockId);
        if (idx === -1) return;
        const nextIdx = direction === 'prev' ? idx - 1 : idx + 1;
        if (nextIdx >= 0 && nextIdx < visible.length) {
          setFocusedBlockId(visible[nextIdx]);
        }
      },

      onDeleteSubtree: (blockId) => {
        updateDay(dateKey, (prev) => removeSubtreeById(prev, blockId));
        if (focusedBlockId === blockId) setFocusedBlockId(null);
      },

      onTagClick: (tag) => {
        setActiveTag((cur) => (cur === tag ? null : tag));
      },
    }),
    [focusedBlockId, journals, updateDay]
  );

  return (
    <div className="app-shell">
      <TopBar
        searchQuery={searchQuery}
        onChangeSearch={setSearchQuery}
        activeTag={activeTag}
        onClearTag={() => setActiveTag(null)}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
        backend={backend}
        saveStatus={saveStatus}
        onJumpToday={() => ensureAndJumpDate(todayKey)}
        onCreateEarlierDay={handleCreateEarlierDay}
      />

      <div className="workspace-grid">
        <main className="journal-stream">
          {loading ? (
            <div className="loading-state">正在加载日志…</div>
          ) : (
            sortedDates.map((dateKey) => (
              <JournalCard
                key={dateKey}
                dateKey={dateKey}
                todayKey={todayKey}
                blocks={journals[dateKey] ?? []}
                searchQuery={searchQuery}
                activeTag={activeTag}
                focusedBlockId={focusedBlockId}
                onFocusBlock={setFocusedBlockId}
                onAppendBlock={handleAppendBlock}
                onCopyMarkdown={handleCopyMarkdown}
                actions={makeDayActions(dateKey)}
                copiedDate={copiedDate}
              />
            ))
          )}
        </main>

        <Sidebar
          todayKey={todayKey}
          selectedDate={selectedDate}
          journals={journals}
          allTags={allTags}
          activeTag={activeTag}
          onSelectDate={ensureAndJumpDate}
          onSelectTag={setActiveTag}
        />
      </div>
    </div>
  );
};

export default App;
