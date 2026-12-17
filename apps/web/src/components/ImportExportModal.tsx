import React, { useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowDownToLine,
  ArrowUpFromLine,
  CheckCircle2,
  FileJson,
  FolderOpen,
  Upload,
  X,
} from 'lucide-react';
import type { BlockRecord, SpaceId } from '../types';
import { getPlatformAdapter } from '../platform/adapter';
import { getTodayKey } from '../utils/date';
import {
  buildImportPlan,
  buildJsonBackupString,
  buildMarkdownZipBytes,
  parseJsonBackup,
  parseMarkdownFileToImportDay,
  parseZipBytesToImportDays,
  type ExportScope,
  type ImportConflictPolicy,
  type ParsedImportDay,
  type PlainTopLevelMode,
} from '../utils/importer';

interface ImportExportModalProps {
  open: boolean;
  currentSpace: SpaceId;
  allRecords: BlockRecord[];
  onClose: () => void;
  onImportRecords: (records: BlockRecord[], summaryText: string) => Promise<void>;
}

interface RawUploadedFile {
  path: string;
  kind: 'md' | 'zip' | 'json';
  text?: string;
  bytes?: Uint8Array;
}

export const ImportExportModal: React.FC<ImportExportModalProps> = ({
  open,
  currentSpace,
  allRecords,
  onClose,
  onImportRecords,
}) => {
  const [tab, setTab] = useState<'import' | 'export'>('import');

  // Import state
  const [rawFiles, setRawFiles] = useState<RawUploadedFile[]>([]);
  const [targetSpace, setTargetSpace] = useState<SpaceId>(currentSpace);
  const [useDetectedSpace, setUseDetectedSpace] = useState(true);
  const [plainTopLevelMode, setPlainTopLevelMode] = useState<PlainTopLevelMode>('note');
  const [conflictPolicy, setConflictPolicy] =
    useState<ImportConflictPolicy>('skip-existing');
  const [parseError, setParseError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);

  // Export state
  const [exportScope, setExportScope] = useState<ExportScope>('all');
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dirInputRef = useRef<HTMLInputElement | null>(null);

  const parsedResult = useMemo<{
    days: ParsedImportDay[];
    hasDetectedSpace: boolean;
    error: string | null;
  }>(() => {
    if (rawFiles.length === 0) {
      return { days: [], hasDetectedSpace: false, error: null };
    }
    const days: ParsedImportDay[] = [];
    try {
      for (const f of rawFiles) {
        if (f.kind === 'zip' && f.bytes) {
          days.push(...parseZipBytesToImportDays(f.bytes, plainTopLevelMode));
        } else if (f.kind === 'json' && f.text !== undefined) {
          days.push(...parseJsonBackup(f.text));
        } else if (f.kind === 'md' && f.text !== undefined) {
          const day = parseMarkdownFileToImportDay(f.path, f.text, plainTopLevelMode);
          if (day) days.push(day);
        }
      }
      const hasDetectedSpace = days.some((d) => d.detectedSpace !== undefined);
      return { days, hasDetectedSpace, error: null };
    } catch (err) {
      return {
        days: [],
        hasDetectedSpace: false,
        error: err instanceof Error ? err.message : '文件解析失败',
      };
    }
  }, [rawFiles, plainTopLevelMode]);

  const plan = useMemo(() => {
    if (parsedResult.days.length === 0) return null;
    return buildImportPlan(parsedResult.days, allRecords, {
      fallbackSpace: targetSpace,
      useDetectedSpace: parsedResult.hasDetectedSpace && useDetectedSpace,
      conflictPolicy,
    });
  }, [
    parsedResult.days,
    parsedResult.hasDetectedSpace,
    allRecords,
    targetSpace,
    useDetectedSpace,
    conflictPolicy,
  ]);

  if (!open) return null;

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setParseError(null);
    const loaded: RawUploadedFile[] = [];

    for (const file of Array.from(fileList)) {
      const relPath =
        (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
        file.name;
      const lower = relPath.toLowerCase();

      if (lower.endsWith('.zip')) {
        const buf = await file.arrayBuffer();
        loaded.push({ path: relPath, kind: 'zip', bytes: new Uint8Array(buf) });
      } else if (lower.endsWith('.json')) {
        const text = await file.text();
        loaded.push({ path: relPath, kind: 'json', text });
      } else if (lower.endsWith('.md') || lower.endsWith('.markdown')) {
        const text = await file.text();
        loaded.push({ path: relPath, kind: 'md', text });
      }
    }

    if (loaded.length === 0) {
      setParseError('未识别到 .md、.zip 或 .json 文件');
      setRawFiles([]);
      return;
    }
    setRawFiles(loaded);
  };

  const handleConfirmImport = async () => {
    if (!plan || plan.recordsToInsert.length === 0) return;
    setImporting(true);
    try {
      const summary = `已导入 ${plan.importedDays} 天（${plan.totalBlocksToInsert} 条）`;
      await onImportRecords(plan.recordsToInsert, summary);
      setRawFiles([]);
      onClose();
    } finally {
      setImporting(false);
    }
  };

  const saveExport = async (blob: Blob, filename: string, successMessage: string) => {
    setExporting(true);
    setExportNotice(null);
    try {
      const saved = await getPlatformAdapter().saveExportFile(blob, filename);
      setExportNotice(saved ? successMessage : '已取消导出');
    } catch (error) {
      setExportNotice(error instanceof Error ? `导出失败：${error.message}` : '导出失败');
    } finally {
      setExporting(false);
    }
  };

  const handleExportZip = () => {
    const { bytes, fileCount } = buildMarkdownZipBytes(allRecords, exportScope);
    if (fileCount === 0) {
      setExportNotice('所选范围内暂无可导出的日志');
      return;
    }
    const today = getTodayKey();
    const scopeLabel = exportScope === 'all' ? 'all' : exportScope;
    const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/zip' });
    void saveExport(
      blob,
      `daily-outline-${scopeLabel}-${today}.zip`,
      `已导出 ${fileCount} 天的 Markdown 文件（.zip）`
    );
  };

  const handleExportJson = () => {
    const { json, blockCount } = buildJsonBackupString(allRecords, exportScope);
    if (blockCount === 0) {
      setExportNotice('所选范围内暂无可导出的记录');
      return;
    }
    const today = getTodayKey();
    const scopeLabel = exportScope === 'all' ? 'all' : exportScope;
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    void saveExport(
      blob,
      `daily-outline-backup-${scopeLabel}-${today}.json`,
      `已导出完整备份（共 ${blockCount} 条块）`
    );
  };

  const effectiveError = parseError ?? parsedResult.error;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card io-modal"
        role="dialog"
        aria-modal="true"
        aria-label="导入与导出"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div className="modal-title-row">
            {tab === 'import' ? (
              <ArrowDownToLine size={16} />
            ) : (
              <ArrowUpFromLine size={16} />
            )}
            <h3>导入 / 导出</h3>
          </div>
          <button
            type="button"
            className="modal-close-btn"
            onClick={onClose}
            aria-label="关闭"
          >
            <X size={15} />
          </button>
        </div>

        <div className="io-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'import'}
            className={`io-tab ${tab === 'import' ? 'active' : ''}`}
            onClick={() => {
              setTab('import');
              setExportNotice(null);
            }}
          >
            导入历史日志
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'export'}
            className={`io-tab ${tab === 'export' ? 'active' : ''}`}
            onClick={() => setTab('export')}
          >
            导出本地备份
          </button>
        </div>

        {tab === 'import' ? (
          <div className="io-panel">
            <p className="io-hint">
              支持 <code>.md</code> 多文件、文件夹、Logseq 导出的 <code>.zip</code> 以及 Daily Outline <code>.json</code> 备份。
            </p>

            <div className="io-pick-row">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".md,.markdown,.zip,.json"
                className="sr-only-input"
                onChange={(e) => {
                  void handleFilesSelected(e.target.files);
                  e.target.value = '';
                }}
              />
              <input
                ref={dirInputRef}
                type="file"
                multiple
                className="sr-only-input"
                {...({
                  webkitdirectory: '',
                  directory: '',
                } as React.InputHTMLAttributes<HTMLInputElement>)}
                onChange={(e) => {
                  void handleFilesSelected(e.target.files);
                  e.target.value = '';
                }}
              />

              <button
                type="button"
                className="io-pick-btn"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={14} />
                <span>选择文件 / ZIP / JSON</span>
              </button>
              <button
                type="button"
                className="io-pick-btn"
                onClick={() => dirInputRef.current?.click()}
              >
                <FolderOpen size={14} />
                <span>选择文件夹</span>
              </button>
            </div>

            <div className="io-options-grid">
              <label className="form-field">
                <span>导入目标空间</span>
                <select
                  value={targetSpace}
                  onChange={(e) => setTargetSpace(e.target.value as SpaceId)}
                >
                  <option value="work">工作空间</option>
                  <option value="life">生活空间</option>
                </select>
              </label>

              <label className="form-field">
                <span>普通顶层行默认形态</span>
                <select
                  value={plainTopLevelMode}
                  onChange={(e) =>
                    setPlainTopLevelMode(e.target.value as PlainTopLevelMode)
                  }
                >
                  <option value="note">普通圆点（默认）</option>
                  <option value="task-open">可勾选（未完成）</option>
                  <option value="task-done">可勾选（已完成）</option>
                </select>
              </label>

              <label className="form-field io-full-span">
                <span>同日已有内容时</span>
                <select
                  value={conflictPolicy}
                  onChange={(e) =>
                    setConflictPolicy(e.target.value as ImportConflictPolicy)
                  }
                >
                  <option value="skip-existing">跳过已有内容的日期（推荐，防覆盖）</option>
                  <option value="append">追加到当天末尾（自动去重相同顶层条目）</option>
                </select>
              </label>

              {parsedResult.hasDetectedSpace && (
                <label className="io-checkbox-row io-full-span">
                  <input
                    type="checkbox"
                    checked={useDetectedSpace}
                    onChange={(e) => setUseDetectedSpace(e.target.checked)}
                  />
                  <span>检测到 work / life 目录结构，按来源自动分空间导入</span>
                </label>
              )}
            </div>

            {effectiveError && <div className="form-error">{effectiveError}</div>}

            {rawFiles.length > 0 && !effectiveError && (
              <div className="io-preview-box">
                {plan && plan.totalSourceDays > 0 ? (
                  <>
                    <div className="io-preview-title">
                      <CheckCircle2 size={14} />
                      <span>
                        已识别 {plan.totalSourceDays} 天日志，本次将导入{' '}
                        <strong>{plan.importedDays} 天</strong>（共{' '}
                        <strong>{plan.totalBlocksToInsert}</strong> 条块）
                      </span>
                    </div>
                    <div className="io-preview-meta">
                      {plan.skippedDays > 0 && (
                        <span>跳过已有日期：{plan.skippedDays} 天</span>
                      )}
                      {plan.deduplicatedRoots > 0 && (
                        <span>跳过重复顶层条目：{plan.deduplicatedRoots} 条</span>
                      )}
                      {plan.totalBlocksToInsert === 0 && (
                        <span>所选日期均已存在，可切换为“追加到当天末尾”</span>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="io-preview-meta">
                    已读取 {rawFiles.length} 个文件，但未识别到有效日期日志（文件名需含 YYYY-MM-DD / YYYY_MM_DD 或首行带日期标题）。
                  </div>
                )}
              </div>
            )}

            <div className="modal-actions">
              <button type="button" className="btn-secondary" onClick={onClose}>
                取消
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={importing || !plan || plan.totalBlocksToInsert === 0}
                onClick={() => void handleConfirmImport()}
              >
                {importing ? '导入中…' : '确认导入'}
              </button>
            </div>
          </div>
        ) : (
          <div className="io-panel">
            <p className="io-hint">
              直接从当前设备本地 IndexedDB 打包导出，无需连接网络或后端服务。
            </p>

            <label className="form-field">
              <span>导出范围</span>
              <select
                value={exportScope}
                onChange={(e) => {
                  setExportScope(e.target.value as ExportScope);
                  setExportNotice(null);
                }}
              >
                <option value="all">全部空间（work/ + life/）</option>
                <option value="work">仅工作空间（work）</option>
                <option value="life">仅生活空间（life）</option>
              </select>
            </label>

            <div className="io-export-cards">
              <button
                type="button"
                className="io-export-card"
                onClick={handleExportZip}
                disabled={exporting}
              >
                <Archive size={18} className="io-export-icon" />
                <div>
                  <strong>导出 Markdown (.zip)</strong>
                  <span>按天生成干净的 YYYY-MM-DD.md，适合归档与 AI 总结</span>
                </div>
              </button>

              <button
                type="button"
                className="io-export-card"
                onClick={handleExportJson}
                disabled={exporting}
              >
                <FileJson size={18} className="io-export-icon" />
                <div>
                  <strong>导出完整备份 (.json)</strong>
                  <span>保留全部层级与状态元数据，适合整库无损恢复</span>
                </div>
              </button>
            </div>

            {(exporting || exportNotice) && (
              <div className="io-notice" role="status">
                {exporting ? '正在导出…' : exportNotice}
              </div>
            )}

            <div className="modal-actions">
              <button type="button" className="btn-secondary" onClick={onClose}>
                完成
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
