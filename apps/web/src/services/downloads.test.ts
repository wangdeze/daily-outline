import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadDownloads, parseDownloads } from './downloads';

const manifest = {
  version: '1.1.0',
  files: {
    windows: { name: 'Daily-Outline_1.1.0_x64-setup.exe', bytes: 12 },
    ubuntu: { name: 'daily-outline_1.1.0_amd64.deb', bytes: 30 },
    android: { name: 'daily-outline-1.1.0-debug.apk', bytes: 18 },
  },
};

afterEach(() => vi.unstubAllGlobals());

describe('web client downloads', () => {
  it('only offers the three same-origin installers', () => {
    const list = parseDownloads(manifest);
    expect(list.version).toBe('1.1.0');
    expect(list.installers.map((item) => item.url)).toEqual([
      '/downloads/Daily-Outline_1.1.0_x64-setup.exe',
      '/downloads/daily-outline_1.1.0_amd64.deb',
      '/downloads/daily-outline-1.1.0-debug.apk',
    ]);
  });

  it('rejects invalid manifests, redirects, path traversal and incorrect file types', () => {
    for (const name of ['https://other.test/file.exe', '../file.exe', 'file%2fapp.exe', 'app.apk']) {
      expect(() => parseDownloads({ ...manifest, files: {
        ...manifest.files, windows: { name, bytes: 1 },
      } })).toThrow();
    }
    expect(() => parseDownloads({ version: '1.1.0', files: {} })).toThrow();
    expect(() => parseDownloads({ ...manifest, version: 'bad' })).toThrow();
  });

  it('supports independent Android and desktop versions as well as older manifests', () => {
    const files = { ...manifest.files, android: { ...manifest.files.android, version: '1.1.0' } };
    const result = parseDownloads({ version: '1.2.0', files });
    expect(result.installers.map((file) => file.version)).toEqual(['1.2.0', '1.2.0', '1.1.0']);
  });

  it('rejects the SPA fallback for a missing manifest', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html></html>')));
    await expect(loadDownloads(new AbortController().signal)).rejects.toThrow();
  });

  it('keeps confirmed downloads when other probes fail or time out', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json(manifest))
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new DOMException('timeout', 'AbortError'))
      .mockResolvedValueOnce(new Response(null, { headers: { 'content-length': '18' } })));
    const result = await loadDownloads(new AbortController().signal);
    expect(result.installers.map((i) => i.available)).toEqual([false, false, true]);
  });

  it('uses HEAD and keeps other downloads available when an installer is HTML or truncated', async () => {
    const head = (bytes: number, type = 'application/octet-stream') =>
      new Response(null, { headers: { 'content-type': type, 'content-length': String(bytes) } });
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json(manifest))
      .mockResolvedValueOnce(head(12, 'text/html; charset=utf-8'))
      .mockResolvedValueOnce(head(30))
      .mockResolvedValueOnce(head(17));
    vi.stubGlobal('fetch', fetcher);
    const result = await loadDownloads(new AbortController().signal);
    expect(result.installers.map((i) => i.available)).toEqual([false, true, false]);
    for (const [url, options] of fetcher.mock.calls.slice(1)) {
      expect(url).toMatch(/^\/downloads\//);
      expect(options).toMatchObject({ method: 'HEAD', redirect: 'error', cache: 'no-store' });
    }
  });
});
