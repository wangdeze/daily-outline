import React, { useEffect, useState } from 'react';
import { Check, Circle, IndentDecrease, IndentIncrease, SquareCheck } from 'lucide-react';
import type { BlockKind } from '../types';

interface MobileKeyboardBarProps {
  visible: boolean;
  isTopLevel: boolean;
  kind: BlockKind;
  onIndent: () => void;
  onOutdent: () => void;
  onToggleKind: () => void;
  onDismiss: () => void;
}

/**
 * Minimal 38px toolbar floating directly above the mobile soft keyboard.
 * Uses visualViewport to track Android/iOS soft keyboard height smoothly,
 * and prevents pointerDown default so tapping actions keeps textarea focus.
 */
export const MobileKeyboardBar: React.FC<MobileKeyboardBarProps> = ({
  visible,
  isTopLevel,
  kind,
  onIndent,
  onOutdent,
  onToggleKind,
  onDismiss,
}) => {
  const [bottomOffset, setBottomOffset] = useState(0);

  useEffect(() => {
    if (!visible || typeof window === 'undefined' || !window.visualViewport) {
      setBottomOffset(0);
      return;
    }
    const vv = window.visualViewport;
    const updateOffset = () => {
      const keyboardHeight = Math.max(
        0,
        window.innerHeight - vv.height - vv.offsetTop
      );
      setBottomOffset(keyboardHeight);
    };
    updateOffset();
    vv.addEventListener('resize', updateOffset);
    vv.addEventListener('scroll', updateOffset);
    return () => {
      vv.removeEventListener('resize', updateOffset);
      vv.removeEventListener('scroll', updateOffset);
    };
  }, [visible]);

  if (!visible) return null;

  const keepFocus = (e: React.MouseEvent | React.TouchEvent) => {
    e.preventDefault();
  };

  return (
    <div
      className="mobile-kb-bar"
      style={{ bottom: `${bottomOffset}px` }}
      role="toolbar"
      aria-label="大纲快捷操作"
    >
      <button
        type="button"
        className="mobile-kb-btn"
        onMouseDown={keepFocus}
        onClick={onIndent}
        aria-label="缩进"
      >
        <IndentIncrease size={16} />
        <span>缩进</span>
      </button>

      <button
        type="button"
        className="mobile-kb-btn"
        onMouseDown={keepFocus}
        onClick={onOutdent}
        disabled={isTopLevel}
        aria-label="升级"
      >
        <IndentDecrease size={16} />
        <span>升级</span>
      </button>

      <button
        type="button"
        className="mobile-kb-btn"
        onMouseDown={keepFocus}
        onClick={onToggleKind}
        disabled={!isTopLevel}
        aria-label="切换勾选框与圆点"
      >
        {kind === 'task' ? <Circle size={15} /> : <SquareCheck size={15} />}
        <span>{kind === 'task' ? '圆点' : '方框'}</span>
      </button>

      <button
        type="button"
        className="mobile-kb-btn mobile-kb-done"
        onMouseDown={keepFocus}
        onClick={onDismiss}
        aria-label="收起键盘"
      >
        <Check size={16} />
        <span>完成</span>
      </button>
    </div>
  );
};
