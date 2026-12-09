import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BlockRecord, OutlineBlock, SpaceId, SyncStateSnapshot } from './types';
import { addDays, getTodayKey } from './utils/date';
import {
  appendTopLevelBlock,
  enterKeyFlat,
  extractTags,
  flattenVisibleIds,
  groupRecordsByDate,
  indentBlockFlat,
  moveBlockVerticalFlat,
  outdentBlockFlat,
  removeBlockLiftChildrenFlat,
  removeSubtreeFlat,
  toggleCollapseFlat,
  toggleDoneFlat,
  toggleKindFlat,
  updateContentFlat,
  type FlatMutationResult,
} from './utils/flatTree';
import { serializeBlocksToMarkdown } from './utils/markdown';
import { localDb } from './services/db';
import { syncEngine } from './services/syncEngine';
import { TopBar } from './components/TopBar';
import { Sidebar } from './components/Sidebar';
import { JournalCard } from './components/JournalCard';
import { SyncModal } from './components/SyncModal';
import { MobileKeyboardBar } from './components/MobileKeyboardBar';
import type { BlockRowActions } from './components/BlockRow';

export const App: React.FC = () => {
  const todayKey = useMemo(() => getTodayKey(), []);

  const [space, setSpace] = useState<SpaceId>('work');
  const [allRecords, setAllRecords] = useState<BlockRecord[]>([]);
  const recordsRef = useRef<BlockRecord[]>([]);

  const [openDatesBySpace, setOpenDatesBySpace] = useState<Record<SpaceId, string[]>>({
    work: [todayKey],
    life: [todayKey],
  });

  const [loading, setLoading] = useState(true);
  const [syncSnapshot, setSyncSnapshot] = useState<SyncStateSnapshot>(() =>
    syncEngine.getSnapshot()
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(todayKey);
  const [focusedBlockId, setFocusedBlockId] = useState<string | null>(null);
  const [copiedDate, setCopiedDate] = useState<string | null>(null);
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [mobileCalendarOpen, setMobileCalendarOpen] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);

  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('daily-outline:theme');
    return saved === 'dark' ? 'dark' : 'light';
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('daily-outline:theme', theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', theme === 'dark' ? '#141619' : '#f8f7f4');
    }
  }, [theme]);

  const reloadFromDb = useCallback(async () => {
    const loaded = await localDb.getAllBlocks();
    recordsRef.current = loaded;
    setAllRecords(loaded);
  }, []);

  useEffect(() => {
    let active = true;

    const init = async () => {
      const savedSpace = await localDb.getKv<SpaceId>('currentSpace');
      const seeded = await localDb.seedIfEmpty(todayKey);
      if (!active) return;

      if (savedSpace === 'work' || savedSpace === 'life') {
        setSpace(savedSpace);
      }
      recordsRef.current = seeded;
      setAllRecords(seeded);
      setLoading(false);

      await syncEngine.start();
    };

    const unsubSync = syncEngine.subscribe(setSyncSnapshot);
    const unsubRemote = syncEngine.onRemoteApplied(() => {
      void reloadFromDb();
    });

    void init();

    return () => {
      active = false;
      unsubSync();
      unsubRemote();
      syncEngine.stop();
    };
  }, [todayKey, reloadFromDb]);

  const handleSwitchSpace = useCallback(
    (nextSpace: SpaceId) => {
      setSpace((prev) => {
        if (prev === nextSpace) return prev;
        void localDb.setKv('currentSpace', nextSpace);
        return nextSpace;
      });
      setFocusedBlockId(null);
      setSearchQuery('');
      setActiveTag(null);
      setSelectedDate(todayKey);
    },
    [todayKey]
  );

  const showSaveFeedback = useCallback((msg: string) => {
    setSaveFeedback(msg);
    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = window.setTimeout(() => {
      setSaveFeedback(null);
      feedbackTimerRef.current = null;
    }, 1600);
  }, []);

  const handleManualSaveAndSync = useCallback(async () => {
    const outcome = await syncEngine.flushNow();
    if (outcome === 'synced') {
      showSaveFeedback('已同步');
    } else if (outcome === 'local') {
      showSaveFeedback('已存本地');
    } else if (outcome === 'offline') {
      showSaveFeedback('已存本地（离线）');
    } else {
      showSaveFeedback('已存本地（待重试）');
    }
  }, [showSaveFeedback]);

  // Global shortcuts: Alt+1 / Alt+2 (Work/Life) and Ctrl+S / Cmd+S (immediate save & sync)
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleManualSaveAndSync();
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        if (e.key === '1') {
          e.preventDefault();
          handleSwitchSpace('work');
        } else if (e.key === '2') {
          e.preventDefault();
          handleSwitchSpace('life');
        }
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [handleSwitchSpace, handleManualSaveAndSync]);

  // Derived journals tree map for the active space
  const journals = useMemo<Record<string, OutlineBlock[]>>(() => {
    const grouped = groupRecordsByDate(allRecords, space);
    for (const d of openDatesBySpace[space]) {
      if (!grouped[d]) grouped[d] = [];
    }
    if (!grouped[todayKey]) grouped[todayKey] = [];
    return grouped;
  }, [allRecords, space, openDatesBySpace, todayKey]);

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

  const mutateDay = useCallback(
    (
      dateKey: string,
      mutator: (dayRecords: BlockRecord[]) => FlatMutationResult
    ): FlatMutationResult => {
      const currentAll = recordsRef.current;
      const dayRecords = currentAll.filter(
        (r) => r.space === space && r.dateKey === dateKey
      );
      const result = mutator(dayRecords);
      if (result.changed.length === 0) return result;

      const changedMap = new Map(result.changed.map((c) => [c.id, c]));
      const seen = new Set<string>();
      const nextAll = currentAll.map((r) => {
        const updated = changedMap.get(r.id);
        if (updated) {
          seen.add(r.id);
          return updated;
        }
        return r;
      });
      for (const c of result.changed) {
        if (!seen.has(c.id)) nextAll.push(c);
      }

      recordsRef.current = nextAll;
      setAllRecords(nextAll);

      void localDb.applyLocalChanges(result.changed).then(() => {
        syncEngine.notifyLocalEdit();
      });

      return result;
    },
    [space]
  );

  const scrollToDate = useCallback((dateKey: string) => {
    setSelectedDate(dateKey);
    requestAnimationFrame(() => {
      const el = document.getElementById(`journal-${dateKey}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }, []);

  const ensureAndJumpDate = useCallback(
    (dateKey: string) => {
      setOpenDatesBySpace((prev) => {
        const list = prev[space];
        if (list.includes(dateKey)) return prev;
        return { ...prev, [space]: [...list, dateKey] };
      });
      scrollToDate(dateKey);
    },
    [space, scrollToDate]
  );

  const handleCreateEarlierDay = useCallback(() => {
    const earliest = sortedDates[sortedDates.length - 1] ?? todayKey;
    ensureAndJumpDate(addDays(earliest, -1));
  }, [sortedDates, todayKey, ensureAndJumpDate]);

  const handleAppendBlock = useCallback(
    (dateKey: string) => {
      const res = mutateDay(dateKey, (dayRecords) =>
        appendTopLevelBlock(dayRecords, space, dateKey, {
          kind: 'task',
          done: false,
          content: '',
        })
      );
      if (res.createdId) setFocusedBlockId(res.createdId);
    },
    [mutateDay, space]
  );

  const handleCopyMarkdown = useCallback(
    async (dateKey: string) => {
      const md = serializeBlocksToMarkdown(journals[dateKey] ?? [], dateKey);
      try {
        await navigator.clipboard.writeText(md);
        setCopiedDate(dateKey);
        window.setTimeout(
          () => setCopiedDate((cur) => (cur === dateKey ? null : cur)),
          1500
        );
      } catch {
        // ignore clipboard errors
      }
    },
    [journals]
  );

  const makeDayActions = useCallback(
    (dateKey: string): BlockRowActions => ({
      onToggleDone: (blockId) => {
        mutateDay(dateKey, (dayRecords) => toggleDoneFlat(dayRecords, blockId));
      },

      onToggleKind: (blockId) => {
        mutateDay(dateKey, (dayRecords) => toggleKindFlat(dayRecords, blockId));
      },

      onToggleCollapse: (blockId) => {
        mutateDay(dateKey, (dayRecords) => toggleCollapseFlat(dayRecords, blockId));
      },

      onChangeContent: (blockId, content) => {
        mutateDay(dateKey, (dayRecords) =>
          updateContentFlat(dayRecords, blockId, content)
        );
      },

      onEnterKey: (blockId, beforeCursor, afterCursor) => {
        const res = mutateDay(dateKey, (dayRecords) =>
          enterKeyFlat(dayRecords, blockId, beforeCursor, afterCursor)
        );
        if (res.createdId) setFocusedBlockId(res.createdId);
      },

      onBackspaceEmpty: (blockId) => {
        const dayBlocks = journals[dateKey] ?? [];
        const visible = flattenVisibleIds(dayBlocks);
        const idx = visible.indexOf(blockId);
        const prevId = idx > 0 ? visible[idx - 1] : visible[idx + 1] ?? null;
        mutateDay(dateKey, (dayRecords) =>
          removeBlockLiftChildrenFlat(dayRecords, blockId)
        );
        setFocusedBlockId(prevId);
      },

      onIndent: (blockId) => {
        mutateDay(dateKey, (dayRecords) => indentBlockFlat(dayRecords, blockId));
      },

      onOutdent: (blockId) => {
        mutateDay(dateKey, (dayRecords) => outdentBlockFlat(dayRecords, blockId));
      },

      onMoveVertical: (blockId, direction) => {
        mutateDay(dateKey, (dayRecords) =>
          moveBlockVerticalFlat(dayRecords, blockId, direction)
        );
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
        mutateDay(dateKey, (dayRecords) => removeSubtreeFlat(dayRecords, blockId));
        if (focusedBlockId === blockId) setFocusedBlockId(null);
      },

      onTagClick: (tag) => {
        setActiveTag((cur) => (cur === tag ? null : tag));
      },
    }),
    [focusedBlockId, journals, mutateDay]
  );

  const focusedRecord = useMemo(() => {
    if (!focusedBlockId) return null;
    return (
      allRecords.find(
        (r) => r.id === focusedBlockId && r.space === space && r.deletedAt === null
      ) ?? null
    );
  }, [allRecords, focusedBlockId, space]);

  const handleDismissKeyboard = useCallback(() => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    setFocusedBlockId(null);
  }, []);

  return (
    <div className="app-shell" data-space={space}>
      <TopBar
        space={space}
        onSwitchSpace={handleSwitchSpace}
        searchQuery={searchQuery}
        onChangeSearch={setSearchQuery}
        activeTag={activeTag}
        onClearTag={() => setActiveTag(null)}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
        syncSnapshot={syncSnapshot}
        saveFeedback={saveFeedback}
        onManualSync={() => void handleManualSaveAndSync()}
        onOpenSyncSettings={() => setSyncModalOpen(true)}
        onOpenMobileCalendar={() => setMobileCalendarOpen(true)}
        onJumpToday={() => ensureAndJumpDate(todayKey)}
        onCreateEarlierDay={handleCreateEarlierDay}
      />

      <div className="workspace-grid">
        <main className="journal-stream">
          {loading ? (
            <div className="loading-state">正在加载本地日志…</div>
          ) : (
            sortedDates.map((dateKey) => (
              <JournalCard
                key={`${space}:${dateKey}`}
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

        <div className="desktop-sidebar-wrap">
          <Sidebar
            key={space}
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

      {mobileCalendarOpen && (
        <div
          className="mobile-sheet-backdrop"
          onClick={() => setMobileCalendarOpen(false)}
        >
          <div
            className="mobile-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="月历与标签"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mobile-sheet-handle" />
            <Sidebar
              key={`mobile-${space}`}
              todayKey={todayKey}
              selectedDate={selectedDate}
              journals={journals}
              allTags={allTags}
              activeTag={activeTag}
              onSelectDate={(dateKey) => {
                ensureAndJumpDate(dateKey);
                setMobileCalendarOpen(false);
              }}
              onSelectTag={(tag) => {
                setActiveTag(tag);
                setMobileCalendarOpen(false);
              }}
            />
          </div>
        </div>
      )}

      <MobileKeyboardBar
        visible={focusedRecord !== null}
        isTopLevel={focusedRecord?.parentId === null}
        kind={focusedRecord?.kind ?? 'note'}
        onIndent={() => {
          if (focusedRecord) {
            mutateDay(focusedRecord.dateKey, (dayRecords) =>
              indentBlockFlat(dayRecords, focusedRecord.id)
            );
          }
        }}
        onOutdent={() => {
          if (focusedRecord) {
            mutateDay(focusedRecord.dateKey, (dayRecords) =>
              outdentBlockFlat(dayRecords, focusedRecord.id)
            );
          }
        }}
        onToggleKind={() => {
          if (focusedRecord) {
            mutateDay(focusedRecord.dateKey, (dayRecords) =>
              toggleKindFlat(dayRecords, focusedRecord.id)
            );
          }
        }}
        onDismiss={handleDismissKeyboard}
      />

      <SyncModal
        open={syncModalOpen}
        syncSnapshot={syncSnapshot}
        onClose={() => setSyncModalOpen(false)}
      />
    </div>
  );
};

export default App;
