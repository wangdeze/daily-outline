import React from 'react';
import { CheckCheck, Copy, Plus } from 'lucide-react';
import type { OutlineBlock } from '../types';
import { formatJournalHeading } from '../utils/date';
import { filterBlocks } from '../utils/flatTree';
import { BlockRow, type BlockRowActions } from './BlockRow';

interface JournalCardProps {
  dateKey: string;
  todayKey: string;
  blocks: OutlineBlock[];
  searchQuery: string;
  activeTag: string | null;
  focusedBlockId: string | null;
  onFocusBlock: (blockId: string | null) => void;
  onAppendBlock: (dateKey: string) => void;
  onCopyMarkdown: (dateKey: string) => void;
  actions: BlockRowActions;
  copiedDate: string | null;
}

export const JournalCard: React.FC<JournalCardProps> = ({
  dateKey,
  todayKey,
  blocks,
  searchQuery,
  activeTag,
  focusedBlockId,
  onFocusBlock,
  onAppendBlock,
  onCopyMarkdown,
  actions,
  copiedDate,
}) => {
  const heading = formatJournalHeading(dateKey, todayKey);
  const visibleBlocks = filterBlocks(blocks, searchQuery, activeTag);
  const isFiltered = searchQuery.trim().length > 0 || activeTag !== null;

  return (
    <section
      id={`journal-${dateKey}`}
      className={`journal-card ${heading.tag === 'today' ? 'is-today' : ''}`}
    >
      <header className="journal-card-header">
        <div className="journal-title-row">
          <h2 className="journal-title">{heading.title}</h2>
          <span className="journal-subtitle">{heading.subtitle}</span>
          {heading.tagLabel && (
            <span className={`date-badge badge-${heading.tag}`}>{heading.tagLabel}</span>
          )}
        </div>

        <button
          type="button"
          className="ghost-action-btn"
          onClick={() => onCopyMarkdown(dateKey)}
          title="复制当天 Markdown"
        >
          {copiedDate === dateKey ? <CheckCheck size={13} /> : <Copy size={13} />}
          <span>{copiedDate === dateKey ? '已复制' : 'MD'}</span>
        </button>
      </header>

      <div className="journal-blocks">
        {visibleBlocks.length === 0 ? (
          <div className="empty-day-hint">
            {isFiltered ? (
              <span>无匹配内容</span>
            ) : (
              <button
                type="button"
                className="empty-add-trigger"
                onClick={() => onAppendBlock(dateKey)}
              >
                <Plus size={14} />
                <span>写点什么…</span>
              </button>
            )}
          </div>
        ) : (
          visibleBlocks.map((block) => (
            <BlockRow
              key={block.id}
              block={block}
              depth={0}
              focusedBlockId={focusedBlockId}
              onFocusBlock={onFocusBlock}
              actions={actions}
            />
          ))
        )}
      </div>

      {!isFiltered && visibleBlocks.length > 0 && (
        <footer className="journal-card-footer">
          <button
            type="button"
            className="add-line-btn"
            onClick={() => onAppendBlock(dateKey)}
          >
            <Plus size={14} />
            <span>新增一行</span>
          </button>
        </footer>
      )}
    </section>
  );
};
