import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  ExternalLink,
  FileText,
  SquareCheck,
  Trash2,
} from 'lucide-react';
import { getPlatformAdapter } from '../platform/adapter';
import type { OutlineBlock } from '../types';
import {
  checkEmbeddedImageBlock,
  clipboardImageToMarkdown,
  getClipboardImage,
} from '../utils/clipboardImage';
import {
  hasDesktopBlockSelection,
  isBlockSelectionPointer,
  startDesktopBlockSelection,
} from '../utils/desktopBlockSelection';
import {
  parseInlineTokens,
  wrapSelectionWithPastedUrl,
} from '../utils/inlineMarkdown';
import { BlockMarkdown } from './BlockMarkdown';
import '../styles/blockSelection.css';

export interface BlockRowActions {
  onToggleDone: (blockId: string) => void;
  onToggleKind: (blockId: string) => void;
  onToggleCollapse: (blockId: string) => void;
  onChangeContent: (blockId: string, content: string) => void;
  onEnterKey: (blockId: string, beforeCursor: string, afterCursor: string) => void;
  onBackspaceEmpty: (blockId: string) => void;
  onIndent: (blockId: string) => void;
  onOutdent: (blockId: string) => void;
  onMoveVertical: (blockId: string, direction: 'up' | 'down') => void;
  onFocusAdjacent: (blockId: string, direction: 'prev' | 'next') => void;
  onDeleteSubtree: (blockId: string) => void;
  onTagClick: (tag: string) => void;
  onNotify?: (msg: string) => void;
}

interface BlockRowProps {
  block: OutlineBlock;
  depth: number;
  focusedBlockId: string | null;
  onFocusBlock: (blockId: string | null) => void;
  actions: BlockRowActions;
}

function renderInlineMarkdown(
  text: string,
  onTagClick: (tag: string) => void,
  onNotify?: (msg: string) => void
): React.ReactNode {
  const tokens = parseInlineTokens(text);
  if (tokens.length === 0) return null;

  return tokens.map((token, idx) => {
    switch (token.type) {
      case 'text':
        return <React.Fragment key={idx}>{token.value}</React.Fragment>;
      case 'code':
        return (
          <code key={idx} className="inline-code">
            {token.value}
          </code>
        );
      case 'strong':
        return (
          <strong key={idx} className="inline-strong">
            {token.value}
          </strong>
        );
      case 'wikilink':
        return (
          <span key={idx} className="inline-wikilink">
            {token.value}
          </span>
        );
      case 'link': {
        const isNamed = token.label !== token.href;
        return (
          <a
            key={idx}
            href={token.href}
            target="_blank"
            rel="noreferrer"
            draggable={false}
            title={token.href}
            className={`inline-link ${isNamed ? 'is-named' : ''}`}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void getPlatformAdapter().openExternalUrl(token.href);
            }}
          >
            <span>{token.label}</span>
            {isNamed && <ExternalLink size={11} className="inline-link-icon" />}
          </a>
        );
      }
      case 'local-link':
        return (
          <button
            key={idx}
            type="button"
            className="inline-local-link"
            title={`${token.path}（点击复制路径）`}
            onClick={(e) => {
              e.stopPropagation();
              void navigator.clipboard
                ?.writeText(token.path)
                .then(() => onNotify?.('已复制本地路径'))
                .catch(() => {});
            }}
          >
            <FileText size={11} className="inline-link-icon" />
            <span>{token.label}</span>
          </button>
        );
      case 'tag':
        return (
          <button
            key={idx}
            type="button"
            className="inline-tag"
            onClick={(e) => {
              e.stopPropagation();
              onTagClick(token.tag);
            }}
          >
            {token.raw}
          </button>
        );
    }
  });
}

export const BlockRow: React.FC<BlockRowProps> = ({
  block,
  depth,
  focusedBlockId,
  onFocusBlock,
  actions,
}) => {
  const isTopLevel = depth === 0;
  const isTopTask = isTopLevel && block.kind === 'task';
  const isDone = isTopTask && block.done;
  const isFocused = focusedBlockId === block.id;
  const hasChildren = block.children.length > 0;
  const hasEmbeddedImage = block.content.includes('](data:image/');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const pointerFocusRef = useRef(false);
  const imagePastePendingRef = useRef(false);
  const [selectionSourceVisible, setSelectionSourceVisible] = useState(false);

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [block.content, isFocused, selectionSourceVisible]);

  useEffect(() => {
    if (isFocused && textareaRef.current) {
      const el = textareaRef.current;
      if (document.activeElement !== el) {
        el.focus();
        const len = el.value.length;
        el.setSelectionRange(len, len);
      }
    }
  }, [isFocused]);

  const handleSelectionPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    const target = event.target;
    if (!(target instanceof Element) || !isBlockSelectionPointer(event.nativeEvent)) return;
    if (target.closest('[data-block-copy-ignore]')) return;
    const content = event.currentTarget;

    if (target.closest('[data-block-selectable]')) {
      pointerFocusRef.current = true;
      window.setTimeout(() => { pointerFocusRef.current = false; }, 0);
      startDesktopBlockSelection(event.nativeEvent, content);
      return;
    }

    if (target === textareaRef.current && block.content) {
      startDesktopBlockSelection(event.nativeEvent, content, () => {
        flushSync(() => {
          setSelectionSourceVisible(true);
          onFocusBlock(null);
        });
        const display = content.querySelector<HTMLElement>('[data-block-selectable]');
        if (!display) {
          setSelectionSourceVisible(false);
          return undefined;
        }
        return { display, restore: () => setSelectionSourceVisible(false) };
      });
    }
  };

  const handlePaste = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const editor = event.currentTarget;
    const original = editor.value;
    const { selectionStart, selectionEnd } = editor;
    const image = getClipboardImage(event.clipboardData);
    if (image) {
      event.preventDefault();
      if (imagePastePendingRef.current) {
        actions.onNotify?.('正在处理上一张图片');
        return;
      }
      imagePastePendingRef.current = true;
      void clipboardImageToMarkdown(image)
        .then((markdown) => {
          if (!editor.isConnected || editor.value !== original) {
            actions.onNotify?.('编辑内容已变化，请重新粘贴图片');
            return;
          }
          const nextValue = original.slice(0, selectionStart) + markdown + original.slice(selectionEnd);
          checkEmbeddedImageBlock(nextValue);
          actions.onChangeContent(block.id, nextValue);
          const cursor = selectionStart + markdown.length;
          requestAnimationFrame(() => editor.setSelectionRange(cursor, cursor));
        })
        .catch((error: unknown) => {
          actions.onNotify?.(error instanceof Error ? error.message : '图片粘贴失败');
        })
        .finally(() => { imagePastePendingRef.current = false; });
      return;
    }

    const pasted = event.clipboardData.getData('text/plain');
    const wrapped = wrapSelectionWithPastedUrl(original, selectionStart, selectionEnd, pasted);
    if (wrapped) {
      event.preventDefault();
      actions.onChangeContent(block.id, wrapped.nextValue);
      requestAnimationFrame(() => editor.setSelectionRange(wrapped.nextCursor, wrapped.nextCursor));
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;

    if (e.key === 'Tab') {
      e.preventDefault();
      if (e.shiftKey) {
        actions.onOutdent(block.id);
      } else {
        actions.onIndent(block.id);
      }
      return;
    }

    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && isTopLevel) {
      e.preventDefault();
      actions.onToggleDone(block.id);
      return;
    }

    if ((e.metaKey || e.ctrlKey) && e.key === '.' && isTopLevel) {
      e.preventDefault();
      actions.onToggleKind(block.id);
      return;
    }

    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      actions.onMoveVertical(block.id, e.key === 'ArrowUp' ? 'up' : 'down');
      return;
    }

    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      const start = el.selectionStart ?? block.content.length;
      const end = el.selectionEnd ?? block.content.length;
      const before = block.content.slice(0, start);
      const after = block.content.slice(end);
      actions.onEnterKey(block.id, before, after);
      return;
    }

    if (e.key === 'Backspace' && block.content.length === 0) {
      e.preventDefault();
      actions.onBackspaceEmpty(block.id);
      return;
    }

    if (e.key === 'ArrowUp' && !e.shiftKey && !e.altKey) {
      const beforeCursor = block.content.slice(0, el.selectionStart ?? 0);
      if (!beforeCursor.includes('\n')) {
        e.preventDefault();
        actions.onFocusAdjacent(block.id, 'prev');
      }
      return;
    }

    if (e.key === 'ArrowDown' && !e.shiftKey && !e.altKey) {
      const afterCursor = block.content.slice(el.selectionEnd ?? block.content.length);
      if (!afterCursor.includes('\n')) {
        e.preventDefault();
        actions.onFocusAdjacent(block.id, 'next');
      }
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      el.blur();
      onFocusBlock(null);
    }
  };

  return (
    <div
      className={`block-node ${isDone ? 'is-done' : ''} ${isFocused ? 'is-focused' : ''}`}
      data-depth={depth}
    >
      <div className="block-row">
        <button
          type="button"
          className={`collapse-btn ${hasChildren ? 'has-children' : 'is-hidden'}`}
          onClick={() => hasChildren && actions.onToggleCollapse(block.id)}
          title={block.collapsed ? '展开' : '折叠'}
          tabIndex={-1}
          aria-label={block.collapsed ? '展开' : '折叠'}
        >
          {block.collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
        </button>

        {isTopTask ? (
          <button
            type="button"
            className={`checkbox-btn ${isDone ? 'checked' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              actions.onToggleDone(block.id);
            }}
            title={isDone ? '单击取消完成' : '单击标记完成 (Ctrl+Enter)'}
            aria-label={isDone ? '取消完成' : '标记完成'}
            aria-pressed={isDone}
          >
            {isDone ? <Check size={12} strokeWidth={3} /> : null}
          </button>
        ) : isTopLevel ? (
          <button
            type="button"
            className="bullet-btn interactive"
            onClick={(e) => {
              e.stopPropagation();
              actions.onToggleKind(block.id);
            }}
            title="普通条目（单击切换为勾选框）"
            aria-label="切换为勾选框"
          >
            <span className="bullet-dot" />
          </button>
        ) : (
          <span className="bullet-static" aria-hidden="true">
            <span className="bullet-dot" />
          </span>
        )}

        <div
          className="block-content-wrap"
          onPointerDownCapture={handleSelectionPointer}
          onClickCapture={(event) => {
            if (event.detail > 0 && hasDesktopBlockSelection(event.currentTarget)) {
              event.preventDefault();
              event.stopPropagation();
            }
          }}
          onClick={() => {
            if (!isFocused) onFocusBlock(block.id);
          }}
        >
          {!selectionSourceVisible && (isFocused || block.content.length === 0) ? (
            <textarea
              ref={textareaRef}
              rows={1}
              value={block.content}
              placeholder={
                isTopLevel
                  ? '输入事项，Enter 新建，Tab 缩进写进展或纪要…'
                  : '记录进展、纪要或提示词（Shift+Enter 换行）…'
              }
              className={`block-textarea${hasEmbeddedImage ? ' has-embedded-image' : ''}`}
              wrap={hasEmbeddedImage ? 'off' : undefined}
              onFocus={() => onFocusBlock(block.id)}
              onBlur={() => {
                setTimeout(() => {
                  if (document.activeElement?.tagName !== 'TEXTAREA') {
                    onFocusBlock(null);
                  }
                }, 0);
              }}
              onChange={(e) => actions.onChangeContent(block.id, e.target.value)}
              onPaste={handlePaste}
              onKeyDown={handleKeyDown}
            />
          ) : (
            <div
              className={`block-display ${selectionSourceVisible ? 'block-selection-source' : ''}`}
              data-block-selectable
              role="textbox"
              tabIndex={0}
              onFocus={(event) => {
                if (event.target === event.currentTarget && !pointerFocusRef.current) {
                  onFocusBlock(block.id);
                }
              }}
            >
              {selectionSourceVisible && !hasEmbeddedImage
                ? block.content
                : <BlockMarkdown
                    text={block.content}
                    renderInline={(text) => renderInlineMarkdown(text, actions.onTagClick, actions.onNotify)}
                  />}
            </div>
          )}

          {block.collapsed && hasChildren && (
            <span className="collapsed-count" title="已折叠子项">
              +{block.children.length}
            </span>
          )}
        </div>

        <div className="block-actions">
          {isTopLevel && (
            <button
              type="button"
              className="row-action-btn"
              onClick={(e) => {
                e.stopPropagation();
                actions.onToggleKind(block.id);
              }}
              title={isTopTask ? '切换为普通圆点 (Ctrl+.)' : '切换为勾选框 (Ctrl+.)'}
            >
              {isTopTask ? <Circle size={13} /> : <SquareCheck size={13} />}
            </button>
          )}
          <button
            type="button"
            className="row-action-btn danger"
            onClick={(e) => {
              e.stopPropagation();
              actions.onDeleteSubtree(block.id);
            }}
            title="删除"
          >
            <Trash2 size={13} />
          </button>
        </div>
      </div>

      {hasChildren && !block.collapsed && (
        <div className="block-children">
          <button
            type="button"
            className="indent-guide"
            onClick={() => actions.onToggleCollapse(block.id)}
            title="点击折叠"
            aria-label="折叠"
            tabIndex={-1}
          />
          <div className="block-children-list">
            {block.children.map((child) => (
              <BlockRow
                key={child.id}
                block={child}
                depth={depth + 1}
                focusedBlockId={focusedBlockId}
                onFocusBlock={onFocusBlock}
                actions={actions}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
