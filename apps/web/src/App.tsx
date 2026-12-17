import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp } from 'lucide-react';
import type { BlockKind, BlockRecord, OutlineBlock, SpaceId, SyncStateSnapshot } from './types';
import { addDays, getTodayKey } from './utils/date';
import { useToday } from './utils/useToday';
import { getPlatformAdapter } from './platform/adapter';
import { DesktopTools } from './components/DesktopTools';
import { CloseBehavior } from './components/CloseBehavior';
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
import {
  applyRedo,
  applyUndo,
  createInitialSpaceHistories,
  pushUndoEntry,
  type UndoHistoryBySpace,
} from './utils/undoHistory';
import { localDb } from './services/db';
import { syncEngine } from './services/syncEngine';
import { TopBar } from './components/TopBar';
import { Sidebar } from './components/Sidebar';
import { JournalCard } from './components/JournalCard';
import { SyncModal } from './components/SyncModal';
import { WelcomeModal } from './components/WelcomeModal';
import { ClientDownloads } from './components/ClientDownloads';
import { ImportExportModal } from './components/ImportExportModal';
import { MobileKeyboardBar } from './components/MobileKeyboardBar';
import type { BlockRowActions } from './components/BlockRow';

type HistoryOptions = { coalesceKey?: string; focusAfter?: string | null };

export const App: React.FC = () => {
  const todayKey = useToday();
  const platform = getPlatformAdapter().name;
  const desktop = platform === 'tauri';
  const [downloadsOpen, setDownloadsOpen] = useState(false);
  const openDownloads = platform === 'web' ? () => setDownloadsOpen(true) : undefined;
  const [panel, setPanel] = useState<'capture' | 'api' | null>(null);

  const [space, setSpace] = useState<SpaceId>('work');
  const [allRecords, setAllRecords] = useState<BlockRecord[]>([]);
  const recordsRef = useRef<BlockRecord[]>([]);

  const [openDatesBySpace, setOpenDatesBySpace] = useState<Record<SpaceId, string[]>>({
    work: [],
    life: [],
  });

  const [loading, setLoading] = useState(true);
  const [syncSnapshot, setSyncSnapshot] = useState<SyncStateSnapshot>(() =>
    syncEngine.getSnapshot()
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [activeTag, setActiveTag] = useState<string | null>(null);
  // A null selection follows today. Explicit calendar selections stay put overnight.
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [focusedBlockId, setFocusedBlockId] = useState<string | null>(null);
  const focusedBlockIdRef = useRef<string | null>(null);
  focusedBlockIdRef.current = focusedBlockId;
  const historyRef = useRef<UndoHistoryBySpace>(createInitialSpaceHistories());
  const [copiedDate, setCopiedDate] = useState<string | null>(null);
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [importExportOpen, setImportExportOpen] = useState(false);
  const [welcomeOpen, setWelcomeOpen] = useState(false);
  const [mobileCalendarOpen, setMobileCalendarOpen] = useState(false);
  const [showBackToTop, setShowBackToTop] = useState(false);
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

  useEffect(() => {
    const handleScroll = () => {
      setShowBackToTop(window.scrollY > 240);
    };
    handleScroll();
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  const handleBackToTop = useCallback(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const reloadFromDb = useCallback(async () => {
    const loaded = await localDb.getAllBlocks();
    recordsRef.current = loaded;
    setAllRecords(loaded);
  }, []);

  useEffect(() => {
    let active = true;

    const init = async () => {
      const [savedSpace, existing, onboardingSeen] = await Promise.all([
        localDb.getKv<SpaceId>('currentSpace'),
        localDb.getAllBlocks(),
        localDb.getKv<boolean>('onboardingSeen'),
      ]);
      if (!active) return;

      if (savedSpace === 'work' || savedSpace === 'life') {
        setSpace(savedSpace);
      }
      recordsRef.current = existing;
      setAllRecords(existing);
      setLoading(false);

      // Show static visual onboarding once on a brand-new client without writing any demo blocks
      if (!onboardingSeen && existing.length === 0) {
        setWelcomeOpen(true);
      }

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
  }, [reloadFromDb]);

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
      setSelectedDate(null);
    },
    []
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

  const handleUndo = useCallback(() => {
    const res = applyUndo(historyRef.current[space], recordsRef.current);
    if (!res) return;
    historyRef.current = {
      ...historyRef.current,
      [space]: res.history,
    };
    recordsRef.current = res.nextAll;
    setAllRecords(res.nextAll);

    if (res.focusId) {
      const alive = res.nextAll.some(
        (r) => r.id === res.focusId && r.space === space && r.deletedAt === null
      );
      setFocusedBlockId(alive ? res.focusId : null);
    } else {
      setFocusedBlockId(null);
    }

    void localDb.applyLocalChanges(res.recordsToApply).then(() => {
      syncEngine.notifyLocalEdit();
    });
    showSaveFeedback('已撤销');
  }, [space, showSaveFeedback]);

  const handleRedo = useCallback(() => {
    const res = applyRedo(historyRef.current[space], recordsRef.current);
    if (!res) return;
    historyRef.current = {
      ...historyRef.current,
      [space]: res.history,
    };
    recordsRef.current = res.nextAll;
    setAllRecords(res.nextAll);

    if (res.focusId) {
      const alive = res.nextAll.some(
        (r) => r.id === res.focusId && r.space === space && r.deletedAt === null
      );
      setFocusedBlockId(alive ? res.focusId : null);
    } else {
      setFocusedBlockId(null);
    }

    void localDb.applyLocalChanges(res.recordsToApply).then(() => {
      syncEngine.notifyLocalEdit();
    });
    showSaveFeedback('已重做');
  }, [space, showSaveFeedback]);

  // Global shortcuts: Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y (Undo/Redo), Alt+1/2 (Work/Life), Ctrl+S (sync)
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;

      const lowerKey = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;
      if (panel || downloadsOpen || document.querySelector('dialog.close-behavior[open]')) return;
      if (desktop && mod && e.altKey && !e.shiftKey && e.code === 'KeyN') {
        e.preventDefault();
        setPanel('capture');
        return;
      }

      if (mod && !e.altKey && (lowerKey === 'z' || lowerKey === 'y')) {
        if (syncModalOpen || importExportOpen || welcomeOpen) return;
        const target = e.target as HTMLElement | null;
        if (
          target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'SELECT' ||
            (target.tagName === 'TEXTAREA' &&
              !target.classList.contains('block-textarea')))
        ) {
          return;
        }

        if (lowerKey === 'z' && !e.shiftKey) {
          e.preventDefault();
          handleUndo();
          return;
        }
        if ((lowerKey === 'z' && e.shiftKey) || (lowerKey === 'y' && !e.shiftKey)) {
          e.preventDefault();
          handleRedo();
          return;
        }
      }

      if (mod && !e.altKey && lowerKey === 's') {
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
    window.addEventListener('keydown', handleGlobalKeyDown, { capture: true });
    return () =>
      window.removeEventListener('keydown', handleGlobalKeyDown, { capture: true });
  }, [
    handleSwitchSpace,
    handleManualSaveAndSync,
    handleUndo,
    handleRedo,
    syncModalOpen,
    importExportOpen,
    welcomeOpen,
    downloadsOpen,
    desktop,
    panel,
  ]);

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

  const showMutation = useCallback(
    (result: FlatMutationResult, historyOpts?: HistoryOptions) => {
      const currentAll = recordsRef.current;
      const focusBefore = focusedBlockIdRef.current;
      const focusAfter =
        historyOpts?.focusAfter !== undefined
          ? historyOpts.focusAfter
          : (result.createdId ?? focusBefore);

      historyRef.current = {
        ...historyRef.current,
        [space]: pushUndoEntry(historyRef.current[space], currentAll, result.changed, {
          coalesceKey: historyOpts?.coalesceKey,
          focusBefore,
          focusAfter,
        }),
      };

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
    },
    [space]
  );

  const mutateDay = useCallback(
    (
      dateKey: string,
      mutator: (dayRecords: BlockRecord[]) => FlatMutationResult,
      historyOpts?: HistoryOptions
    ): FlatMutationResult => {
      const dayRecords = recordsRef.current.filter(
        (r) => r.space === space && r.dateKey === dateKey
      );
      const result = mutator(dayRecords);
      if (result.changed.length === 0) return result;
      showMutation(result, historyOpts);
      void localDb.applyLocalChanges(result.changed).then(() => {
        syncEngine.notifyLocalEdit();
      });

      return result;
    },
    [space, showMutation]
  );

  const saveCapture = async (content: string, kind: BlockKind) => {
    const date = getTodayKey();
    const day = recordsRef.current.filter((r) => r.space === space && r.dateKey === date);
    const result = appendTopLevelBlock(day, space, date, { content, kind });
    await localDb.applyLocalChanges(result.changed);
    showMutation(result, { focusAfter: null });
    syncEngine.notifyLocalEdit();
    showSaveFeedback('已记入今天');
  };

  const scrollToDate = useCallback((dateKey: string) => {
    setSelectedDate(dateKey === getTodayKey() ? null : dateKey);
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
        mutateDay(
          dateKey,
          (dayRecords) => updateContentFlat(dayRecords, blockId, content),
          { coalesceKey: `content:${blockId}`, focusAfter: blockId }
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
        mutateDay(
          dateKey,
          (dayRecords) => removeBlockLiftChildrenFlat(dayRecords, blockId),
          { focusAfter: prevId }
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
        const nextFocus = focusedBlockId === blockId ? null : focusedBlockId;
        mutateDay(
          dateKey,
          (dayRecords) => removeSubtreeFlat(dayRecords, blockId),
          { focusAfter: nextFocus }
        );
        if (focusedBlockId === blockId) setFocusedBlockId(null);
      },

      onTagClick: (tag) => {
        setActiveTag((cur) => (cur === tag ? null : tag));
      },

      onNotify: (msg) => {
        showSaveFeedback(msg);
      },
    }),
    [focusedBlockId, journals, mutateDay, showSaveFeedback]
  );

  const handleCloseWelcome = useCallback(() => {
    setWelcomeOpen(false);
    void localDb.setKv('onboardingSeen', true);
  }, []);

  const handleWelcomeConnectSync = useCallback(() => {
    setWelcomeOpen(false);
    void localDb.setKv('onboardingSeen', true);
    setSyncModalOpen(true);
  }, []);

  const handleImportRecords = useCallback(
    async (records: BlockRecord[], summaryText: string) => {
      if (records.length === 0) return;
      const prevAll = recordsRef.current;
      for (const targetSpace of ['work', 'life'] as const) {
        const subset = records.filter((r) => r.space === targetSpace);
        if (subset.length > 0) {
          historyRef.current = {
            ...historyRef.current,
            [targetSpace]: pushUndoEntry(
              historyRef.current[targetSpace],
              prevAll,
              subset,
              { focusBefore: focusedBlockIdRef.current, focusAfter: null }
            ),
          };
        }
      }
      await localDb.applyLocalChanges(records, { queueForSync: true });
      await reloadFromDb();
      syncEngine.notifyLocalEdit();
      showSaveFeedback(summaryText);
    },
    [reloadFromDb, showSaveFeedback]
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
        canUndo={historyRef.current[space].past.length > 0}
        canRedo={historyRef.current[space].future.length > 0}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onOpenSyncSettings={() => setSyncModalOpen(true)}
        onOpenImportExport={() => setImportExportOpen(true)}
        onOpenGuide={() => setWelcomeOpen(true)}
        onOpenDownloads={openDownloads}
        onOpenDesktopTools={setPanel}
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
            selectedDate={selectedDate ?? todayKey}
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
              selectedDate={selectedDate ?? todayKey}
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

      {showBackToTop && (
        <button
          type="button"
          className={`back-to-top-btn ${focusedRecord ? 'is-obscured-mobile' : ''}`}
          onClick={handleBackToTop}
          title="返回顶部"
          aria-label="返回顶部"
        >
          <ArrowUp size={16} />
        </button>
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

      {desktop && <CloseBehavior />}
      {desktop && !loading && (
        <DesktopTools
          space={space}
          today={todayKey}
          panel={panel}
          onPanel={setPanel}
          onCapture={saveCapture}
        />
      )}

      <SyncModal
        open={syncModalOpen}
        syncSnapshot={syncSnapshot}
        onClose={() => setSyncModalOpen(false)}
      />

      <WelcomeModal
        open={welcomeOpen}
        onOpenDownloads={openDownloads}
        onStartBlank={handleCloseWelcome}
        onConnectSync={handleWelcomeConnectSync}
      />

      {downloadsOpen && <ClientDownloads onClose={() => setDownloadsOpen(false)} />}

      <ImportExportModal
        open={importExportOpen}
        currentSpace={space}
        allRecords={allRecords}
        onClose={() => setImportExportOpen(false)}
        onImportRecords={handleImportRecords}
      />
    </div>
  );
};

export default App;
