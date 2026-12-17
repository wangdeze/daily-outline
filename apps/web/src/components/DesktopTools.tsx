import { useEffect, useRef, useState } from 'react';
import { CheckSquare, Circle, Copy, Laptop, PenLine, X } from 'lucide-react';
import { invokeDesktop } from '../platform/adapter';
import { localDb } from '../services/db';
import { LOCAL_API_URL, readSkill, type LocalRequest } from '../services/localSkills';
import type { BlockKind, SpaceId } from '../types';
import './desktopTools.css';

type ApiConfig = { token: string; space: SpaceId };
type Shortcut = { accelerator: string; registered: boolean; reason: string | null };
interface DesktopToolsProps {
  space: SpaceId;
  today: string;
  panel: 'capture' | 'api' | null;
  onPanel: (panel: DesktopToolsProps['panel']) => void;
  onCapture: (text: string, kind: BlockKind) => Promise<void>;
}

function createToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (n) => n.toString(16).padStart(2, '0')).join('');
}

async function answerQuery(event: Event) {
  const request = (event as CustomEvent<LocalRequest>).detail;
  const reply = await readSkill(request).catch(() => ({
    status: 503,
    body: { error: 'Failed to read the local journal' },
  }));
  await invokeDesktop('local_api_reply', { id: request.id, ...reply });
}

const API_KEY = 'localReadApi';
const spaceNames = { work: '工作', life: '生活' };

export function DesktopTools({ space, today, panel, onPanel, onCapture }: DesktopToolsProps) {
  const [api, setApi] = useState<ApiConfig | null>(null);
  const [shortcut, setShortcut] = useState<Shortcut | null>(null);
  const [apiError, setApiError] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const [busy, setBusy] = useState(true);
  const [draft, setDraft] = useState({ work: '', life: '' });
  const [kind, setKind] = useState<BlockKind>('note');
  const [saving, setSaving] = useState(false);
  const [captureError, setCaptureError] = useState('');
  const editor = useRef<HTMLTextAreaElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    let active = true;
    const showCapture = async () => {
      if (await invokeDesktop<boolean>('take_quick_capture_request')) {
        onPanel('capture');
        editor.current?.focus();
      }
    };
    const init = async () => {
      if (!active) return;
      void showCapture();
      void invokeDesktop<Shortcut>('quick_capture_shortcut_status').then(setShortcut);
      try {
        const saved = await localDb.getKv<ApiConfig>(API_KEY);
        if (saved && active) {
          await invokeDesktop('configure_local_api', { ...saved });
          setApi(saved);
        }
      } catch (error) {
        setApiError(String(error));
      } finally {
        if (active) setBusy(false);
      }
    };
    queueMicrotask(init);
    window.addEventListener('daily-outline:local-read', answerQuery);
    window.addEventListener('daily-outline:quick-capture', showCapture);
    return () => {
      active = false;
      window.removeEventListener('daily-outline:local-read', answerQuery);
      window.removeEventListener('daily-outline:quick-capture', showCapture);
    };
  }, [onPanel]);

  useEffect(() => {
    setCopyStatus('');
    setCaptureError('');
    if (panel) {
      dialog.current?.showModal();
      editor.current?.focus();
    }
    return () => dialog.current?.close();
  }, [panel]);

  const toggleApi = async () => {
    setBusy(true);
    setApiError('');
    setCopyStatus('');
    const next = api ? null : { space, token: createToken() };
    try {
      await invokeDesktop('configure_local_api', next ?? { token: null, space: null });
      setApi(next);
      try {
        await localDb.setKv(API_KEY, next);
      } catch {
        // Preserve the runtime state if saving preferences fails.
        setApiError('当前设置已生效，但无法保存到本地。重启后请重新检查。');
      }
    } catch (error) {
      setApiError(String(error));
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (saving || !draft[space].trim()) return;
    setSaving(true);
    try {
      await onCapture(draft[space], kind);
      setDraft((prev) => ({ ...prev, [space]: '' }));
      onPanel(null);
    } catch {
      setCaptureError('保存失败，内容已保留，请重试。');
    } finally {
      setSaving(false);
    }
  };

  if (!panel) return null;
  const isCapture = panel === 'capture';
  return (
    <dialog
      className="modal-card desktop-tools"
      ref={dialog}
      aria-labelledby="desktop-tools-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) onPanel(null);
      }}
    >
      <header className="modal-header">
        <div className="modal-title-row">
          {isCapture ? <PenLine size={17} /> : <Laptop size={17} />}
          <h3 id="desktop-tools-title">{isCapture ? '随手记' : '本机只读 API'}</h3>
        </div>
        <button type="button" className="modal-close-btn" aria-label="关闭" disabled={saving} onClick={() => onPanel(null)}>
          <X size={17} />
        </button>
      </header>
      {isCapture ? (
        <div className="modal-form">
          <label className="form-field">
            <span>{spaceNames[space]} · {today}</span>
            <textarea
              ref={editor}
              rows={4}
              placeholder="记点什么…"
              readOnly={saving}
              value={draft[space]}
              onChange={(event) => setDraft({ ...draft, [space]: event.target.value })}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void save();
                }
              }}
            />
          </label>
          {captureError && <div className="form-error" role="alert">{captureError}</div>}
          <div className="capture-actions">
            <button
              type="button"
              className="capture-kind"
              onClick={() => setKind(kind === 'note' ? 'task' : 'note')}
              aria-pressed={kind === 'task'}
              title="切换笔记和任务"
            >
              {kind === 'note' ? <Circle size={12} /> : <CheckSquare size={14} />}
              {kind === 'note' ? '笔记' : '任务'}
            </button>
            <span>Shift + Enter 换行</span>
            <button type="button" className="btn-primary" disabled={saving || !draft[space].trim()} onClick={save}>
              {saving ? '保存中…' : '保存 ↵'}
            </button>
          </div>
          {shortcut && (
            <div className="desktop-tools-help">
              {shortcut.registered ? '全局唤出 · ' + shortcut.accelerator : (
                <>{shortcut.reason === 'wayland' ? 'Wayland 会话' : '快捷键不可用'}，可在系统快捷键中绑定 <code>daily-outline --quick-capture</code></>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="modal-form">
          <p>允许本机工具读取「{spaceNames[api?.space ?? space]}」的日志、任务和搜索结果。仅在桌面应用运行时可用。</p>
          <code>{LOCAL_API_URL}/skills</code>
          <p>请求头使用 <code>Authorization: Bearer &lt;令牌&gt;</code>。关闭后令牌失效。</p>
          {apiError && <div className="form-error" role="alert">{apiError}</div>}
          {copyStatus && <div role="status">{copyStatus}</div>}
          <div className="modal-actions">
            {api && (
              <button type="button" className="btn-secondary" onClick={async () => {
                try {
                  await navigator.clipboard.writeText(api.token);
                  setCopyStatus('已复制令牌');
                } catch {
                  setCopyStatus('复制失败，请检查剪贴板权限。');
                }
              }}>
                <Copy size={13} /> 复制令牌
              </button>
            )}
            <button type="button" disabled={busy} className={api ? 'btn-secondary-danger' : 'btn-primary'} onClick={toggleApi}>
              {api ? '关闭接口' : '开启' + spaceNames[space] + '空间接口'}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
