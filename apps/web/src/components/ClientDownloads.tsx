import { useEffect, useRef, useState } from 'react';
import { Download, Laptop, Monitor, Smartphone, X } from 'lucide-react';
import { loadDownloads, type Downloads } from '../services/downloads';
import './clientDownloads.css';

const platforms = {
  windows: { label: 'Windows', detail: 'x64 · EXE 安装包', Icon: Monitor },
  ubuntu: { label: 'Ubuntu', detail: 'amd64 · DEB', Icon: Laptop },
  android: { label: 'Android', detail: 'APK', Icon: Smartphone },
};

export function ClientDownloads({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<Downloads | 'loading' | 'error'>('loading');

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 10000);
    let active = true;
    setData('loading');
    void loadDownloads(controller.signal)
      .then((result) => { if (active) setData(result); })
      .catch(() => { if (active) setData('error'); })
      .finally(() => window.clearTimeout(timeout));
    return () => {
      active = false;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [attempt]);

  const canRetry = data === 'error' ||
    (data !== 'loading' && data.installers.some((file) => !file.available));

  return (
    <dialog
      className="client-downloads"
      ref={dialog}
      aria-labelledby="download-heading"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}
    >
      <div className="modal-card">
        <div className="modal-header">
          <div className="modal-title-row">
            <h3 id="download-heading">下载客户端</h3>
          </div>
          <button
            type="button" className="modal-close-btn" aria-label="关闭下载窗口"
            onClick={() => dialog.current?.close()}
          >
            <X size={16} />
          </button>
        </div>
        <div className="download-list" aria-live="polite" aria-busy={data === 'loading'}>
          {data === 'loading' && <p>正在检查安装包…</p>}
          {data === 'error' && <p>暂时无法获取安装包列表，请稍后重试。</p>}
          {typeof data === 'object' && data.installers.map(({ client, available, url, bytes, version }) => {
            const { label, detail, Icon } = platforms[client];
            const debug = client === 'android' && url.endsWith('-debug.apk');
            return (
              <a
                key={client}
                className="download-item"
                href={available ? url : undefined}
                download={available || undefined}
                aria-disabled={!available}
              >
                <span className="download-platform"><Icon size={19} /></span>
                <span className="download-description">
                  <span><strong>{label}</strong> <span className="download-version">v{version}</span></span>
                  <small>{detail}{debug && ' 调试版'} · {(bytes / 1048576).toFixed(1)} MiB</small>
                </span>
                {available ? <Download size={16} aria-label="下载" /> : <small>暂不可用</small>}
              </a>
            );
          })}
          {canRetry && (
            <button className="nav-btn" type="button" onClick={() => setAttempt((n) => n + 1)}>
              重新检查
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
}
