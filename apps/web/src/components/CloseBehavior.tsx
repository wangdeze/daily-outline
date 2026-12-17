import { useEffect, useRef, useState } from 'react';
import { Power, Settings2, X } from 'lucide-react';
import { invokeDesktop } from '../platform/adapter';
import { localDb } from '../services/db';
import {
  readClosePreference, saveClosePreference, type CloseAction, type ClosePreference,
} from '../services/closeBehavior';
import './closeBehavior.css';

export function CloseBehavior() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<'ask' | 'settings' | null>(null);
  const [preference, setPreference] = useState<ClosePreference>('ask');
  const [hasTray, setHasTray] = useState(false);
  const [remember, setRemember] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);

  async function perform(action: CloseAction, persist: boolean) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      if (persist) await saveClosePreference(action);
      if (action === 'quit') {
        await localDb.waitForLocalWrites();
        await invokeDesktop('quit_app');
      } else {
        await invokeDesktop('hide_to_tray');
      }
      setMode(null);
    } catch {
      setError('操作未完成，请重试。也可以从托盘菜单退出。');
      setMode('ask');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  useEffect(() => {
    let active = true;
    const open = async (settings: boolean) => {
      if (pending.current || dialog.current?.open) return;
      const saved = await readClosePreference();
      if (!active || pending.current || dialog.current?.open) return;
      setError('');
      setRemember(false);
      setPreference(saved);
      if (settings) setMode('settings');
      else if (saved === 'ask') setMode('ask');
      else await perform(saved, false);
    };
    const close = () => void open(false);
    const settings = () => void open(true);
    const dismiss = () => setMode(null);
    const status = (event: Event) => setHasTray((event as CustomEvent<boolean>).detail);
    window.addEventListener('daily-outline:close-request', close);
    window.addEventListener('daily-outline:close-settings', settings);
    window.addEventListener('daily-outline:quick-capture', dismiss);
    window.addEventListener('daily-outline:tray-status', status);
    void invokeDesktop<boolean>('enable_close_handler')
      .then((available) => { if (active) setHasTray(available); })
      .catch(() => {});
    return () => {
      active = false;
      window.removeEventListener('daily-outline:close-request', close);
      window.removeEventListener('daily-outline:close-settings', settings);
      window.removeEventListener('daily-outline:quick-capture', dismiss);
      window.removeEventListener('daily-outline:tray-status', status);
    };
  }, []);

  useEffect(() => {
    const element = dialog.current;
    if (mode) element?.showModal();
    return () => element?.close();
  }, [mode]);

  const save = async () => {
    setBusy(true);
    try {
      await saveClosePreference(preference);
      setMode(null);
    } catch {
      setError('未能保存设置，请重试。');
    } finally {
      setBusy(false);
    }
  };

  const settings = mode === 'settings';
  const hideLabel = hasTray ? '隐藏到托盘' : '最小化到任务栏';
  const options = [
    ['ask', '每次询问'],
    ['hide', '隐藏到托盘'],
    ['quit', '直接退出'],
  ] as const;

  return (
    <dialog
      ref={dialog} className="modal-card close-behavior"
      aria-labelledby="close-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) setMode(null);
      }}
    >
      <header className="modal-header">
        <div className="modal-title-row">
          {settings ? <Settings2 size={17} /> : <Power size={17} />}
          <h3 id="close-title">{settings ? '关闭设置' : '关闭 Daily Outline？'}</h3>
        </div>
        <button type="button" className="modal-close-btn" aria-label="取消关闭" disabled={busy} onClick={() => setMode(null)}>
          <X size={16} />
        </button>
      </header>
      {settings && (
        <fieldset disabled={busy}>
          <legend>点击关闭按钮或按 Alt+F4 时</legend>
          {options.map(([value, label]) => (
            <label key={value}>
              <input
                type="radio" name="close-preference" value={value}
                checked={preference === value} onChange={() => setPreference(value)}
              />
              {label}
            </label>
          ))}
        </fieldset>
      )}
      <p>
        {hasTray
          ? '隐藏后应用会继续运行，可从托盘或应用图标重新打开。'
          : '当前没有可用的托盘，隐藏时会改为最小化到任务栏。'}
        退出后，随手记快捷键和本机 API 将停止。
      </p>
      {!settings && (
        <label>
          <input type="checkbox" checked={remember} disabled={busy} onChange={(event) => setRemember(event.target.checked)} />
          将本次选择设为默认
        </label>
      )}
      {error && <div className="form-error" role="alert">{error}</div>}
      <div className="modal-actions">
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => setMode(null)}>取消</button>
        {settings ? (
          <button type="button" className="btn-primary" disabled={busy} onClick={save}>保存设置</button>
        ) : (
          <>
            <button type="button" className="btn-secondary-danger" disabled={busy} onClick={() => perform('quit', remember)}>直接退出</button>
            <button type="button" className="btn-primary" disabled={busy} onClick={() => perform('hide', remember)}>{hideLabel}</button>
          </>
        )}
      </div>
    </dialog>
  );
}
