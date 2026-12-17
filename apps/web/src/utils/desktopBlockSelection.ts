const BLOCK_TEXT = '[data-block-selectable]';
const IGNORE_TEXT = '[data-block-copy-ignore]';

type SelectionPoint = { node: Node; offset: number };

interface EditorSelectionSource {
  display: HTMLElement;
  restore: () => void;
}

interface SelectionGesture {
  stream: HTMLElement;
  dispose: () => void;
}

let gesture: SelectionGesture | undefined;

export function isBlockSelectionPointer(event: PointerEvent): boolean {
  return event.pointerType === 'mouse' && event.button === 0 && !event.ctrlKey;
}

export function hasDesktopBlockSelection(element: HTMLElement): boolean {
  const selection = element.ownerDocument.getSelection();
  return Boolean(gesture?.stream.contains(element) && selection && !selection.isCollapsed);
}

function pointAt(
  block: HTMLElement,
  clientX: number,
  clientY: number,
  after: boolean
): SelectionPoint {
  const doc = block.ownerDocument;
  const rect = block.getBoundingClientRect();
  const x = Math.max(rect.left, Math.min(clientX, rect.right - 1));
  const y = Math.max(rect.top, Math.min(clientY, rect.bottom - 1));
  const caret = doc.caretPositionFromPoint?.(x, y);
  if (caret && block.contains(caret.offsetNode)) {
    return { node: caret.offsetNode, offset: caret.offset };
  }
  const range = doc.caretRangeFromPoint?.(x, y);
  if (range && block.contains(range.startContainer)) {
    return { node: range.startContainer, offset: range.startOffset };
  }
  return { node: block, offset: after ? block.childNodes.length : 0 };
}

function blockAtPoint(stream: HTMLElement, x: number, y: number): HTMLElement | null {
  const hit = stream.ownerDocument.elementFromPoint(x, y);
  if (!hit || !stream.contains(hit)) return null;
  return hit.closest<HTMLElement>(BLOCK_TEXT) ??
    hit.closest('.block-row')?.querySelector<HTMLElement>(BLOCK_TEXT) ?? null;
}

/** Keeps rendered text and explicit line breaks, clipping only the selected ends. */
function getBlockText(block: HTMLElement, range: Range): string {
  const walker = block.ownerDocument.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  let result = '';
  let lastCell: HTMLTableCellElement | null = null;

  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!parent || parent.closest(IGNORE_TEXT) || !range.intersectsNode(node)) continue;
    const text = node.nodeValue ?? '';
    const start = range.startContainer === node ? range.startOffset : 0;
    const end = range.endContainer === node ? range.endOffset : text.length;
    if (end <= start) continue;

    const cell = parent.closest<HTMLTableCellElement>('td, th');
    if (cell !== lastCell && result) {
      result += cell && lastCell && cell.parentElement === lastCell.parentElement ? '\t' : '\n';
    }
    result += text.slice(start, end);
    lastCell = cell;
  }

  return result;
}

export function startDesktopBlockSelection(
  event: PointerEvent,
  content: HTMLElement,
  showEditorSource?: () => EditorSelectionSource | undefined
): void {
  if (!isBlockSelectionPointer(event)) return;
  const stream = content.closest<HTMLElement>('.journal-stream');
  const editor = event.target instanceof HTMLTextAreaElement ? event.target : undefined;
  const display = event.target instanceof Element ? event.target.closest(BLOCK_TEXT) : null;
  if (!stream || (!display && !showEditorSource)) return;

  gesture?.dispose();
  const doc = content.ownerDocument;
  const listeners = new AbortController();
  const { signal } = listeners;
  let pressed = true;
  let source: EditorSelectionSource | undefined;
  let anchor: SelectionPoint | undefined;
  let lastPointer = event;
  let editorOffset: number | undefined;

  const dispose = () => {
    listeners.abort();
    stream.removeAttribute('data-block-selection');
    source?.restore();
    if (gesture?.dispose === dispose) gesture = undefined;
  };

  const updateRange = () => {
    if (!pressed || !editor) return;
    const { clientX, clientY } = lastPointer;
    if (!source && editorOffset === undefined) {
      editorOffset = editor.selectionDirection === 'backward' ? editor.selectionEnd : editor.selectionStart;
    }
    const target = blockAtPoint(stream, clientX, clientY);
    if (!target) return;

    if (!source) {
      const bounds = editor.getBoundingClientRect();
      if (content.contains(target) || (clientY >= bounds.top && clientY <= bounds.bottom)) return;
      source = showEditorSource?.();
      if (!source) return;
      // The native textarea updates its selection independently of document ranges.
      // Locate the original mouse position in the same editable text after swapping views.
      anchor = pointAt(source.display, event.clientX, event.clientY, false);
      if (anchor.node === source.display && source.display.firstChild?.nodeType === Node.TEXT_NODE) {
        anchor = { node: source.display.firstChild, offset: editorOffset ?? 0 };
      }
    }

    if (anchor) {
      const end = pointAt(target, clientX, clientY, clientY > event.clientY);
      doc.getSelection()?.setBaseAndExtent(anchor.node, anchor.offset, end.node, end.offset);
    }
  };

  const onCopy = (copyEvent: ClipboardEvent) => {
    if (copyEvent.defaultPrevented || !copyEvent.clipboardData) return;
    if (doc.activeElement instanceof HTMLTextAreaElement && !source) return;
    const selection = doc.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    const parts = Array.from(stream.querySelectorAll<HTMLElement>(BLOCK_TEXT))
      .filter((block) => range.intersectsNode(block))
      .map((block) => getBlockText(block, range))
      .filter((text) => text.length > 0);
    if (!parts.length) return;
    copyEvent.clipboardData.setData('text/plain', parts.join('\n'));
    copyEvent.preventDefault();
  };

  const finish = (pointer: PointerEvent) => {
    if (pointer.pointerId !== event.pointerId) return;
    pressed = false;
    if (!hasDesktopBlockSelection(content)) dispose();
  };

  gesture = { stream, dispose };
  stream.setAttribute('data-block-selection', '');
  doc.addEventListener('pointerdown', (pointer) => {
    // Keep the selected range available to the mouse context menu.
    if (pointer.button === 0 && !pointer.ctrlKey) dispose();
  }, { capture: true, signal });
  doc.addEventListener('pointerup', finish, { capture: true, signal });
  doc.addEventListener('pointercancel', (pointer) => {
    if (pressed && pointer.pointerId === event.pointerId) dispose();
  }, { signal });
  doc.defaultView?.addEventListener('blur', () => {
    if (pressed) dispose();
  }, { signal });
  doc.addEventListener('selectionchange', () => {
    if (!pressed && !hasDesktopBlockSelection(content)) dispose();
  }, { signal });
  doc.addEventListener('copy', onCopy, { signal });

  if (editor) {
    doc.addEventListener('pointermove', (pointer) => {
      if (pointer.pointerId !== event.pointerId) return;
      lastPointer = pointer;
      updateRange();
    }, { capture: true, signal });
    doc.addEventListener('scroll', updateRange, { capture: true, signal });
  }
}
