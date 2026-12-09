import React, { useEffect, useState } from 'react';
import { Cloud, CloudOff, X } from 'lucide-react';
import type { SyncStateSnapshot } from '../types';
import { getDefaultDeviceName } from '../platform/adapter';
import { localDb } from '../services/db';
import { getDefaultServerUrl, syncEngine } from '../services/syncEngine';

interface SyncModalProps {
  open: boolean;
  syncSnapshot: SyncStateSnapshot;
  onClose: () => void;
}

export const SyncModal: React.FC<SyncModalProps> = ({
  open,
  syncSnapshot,
  onClose,
}) => {
  const [serverUrl, setServerUrl] = useState(getDefaultServerUrl());
  const [deviceName, setDeviceName] = useState(() => getDefaultDeviceName());
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setPassword('');
    void Promise.all([
      localDb.getKv<string>('serverUrl'),
      localDb.getKv<string>('deviceName'),
    ]).then(([savedUrl, savedName]) => {
      if (savedUrl) setServerUrl(savedUrl);
      if (savedName) setDeviceName(savedName);
    });
  }, [open]);

  if (!open) return null;

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    const res = await syncEngine.login(serverUrl, deviceName, password);
    setSubmitting(false);
    if (res.ok) {
      onClose();
    } else {
      setError(res.error ?? '连接失败');
    }
  };

  const handleDisconnect = async () => {
    await syncEngine.disconnect();
    onClose();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-label="云端同步设置"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div className="modal-title-row">
            {syncSnapshot.connected ? <Cloud size={16} /> : <CloudOff size={16} />}
            <h3>云端同步设置</h3>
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

        <form className="modal-form" onSubmit={handleConnect}>
          <label className="form-field">
            <span>服务器地址</span>
            <input
              type="url"
              value={serverUrl}
              onChange={(e) => setServerUrl(e.target.value)}
              placeholder="https://outline.tqs.homes"
              required
            />
          </label>

          <label className="form-field">
            <span>设备名称</span>
            <input
              type="text"
              value={deviceName}
              onChange={(e) => setDeviceName(e.target.value)}
              placeholder="例如：Ubuntu-公司 / Win-家 / Android"
              maxLength={80}
              required
            />
          </label>

          <label className="form-field">
            <span>同步主口令</span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="输入家庭服务器主口令"
              required
            />
          </label>

          {error && <div className="form-error">{error}</div>}

          <div className="modal-actions">
            {syncSnapshot.connected && (
              <button
                type="button"
                className="btn-secondary-danger"
                onClick={handleDisconnect}
              >
                断开同步
              </button>
            )}
            <button type="submit" className="btn-primary" disabled={submitting}>
              {submitting
                ? '连接中…'
                : syncSnapshot.connected
                  ? '重新认证并同步'
                  : '连接并同步'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
