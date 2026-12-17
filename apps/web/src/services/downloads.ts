const formats = { windows: '.exe', ubuntu: '.deb', android: '.apk' } as const;
type Client = keyof typeof formats;

interface Installer {
  client: Client;
  version: string;
  url: string;
  bytes: number;
  available: boolean;
}

export interface Downloads {
  version: string;
  installers: Installer[];
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Never use a remote URL or a path supplied by the manifest.
export function parseDownloads(data: unknown): Downloads {
  if (
    !isObject(data) || typeof data.version !== 'string' ||
    !/^\d+\.\d+\.\d+$/.test(data.version) || !isObject(data.files)
  ) {
    throw new Error('Invalid download manifest');
  }
  const { version, files } = data;
  const installers = (Object.keys(formats) as Client[]).map((client) => {
    const file = files[client];
    if (
      !isObject(file) || typeof file.name !== 'string' ||
      !/^[a-zA-Z0-9][a-zA-Z0-9_.-]+$/.test(file.name) ||
      !file.name.endsWith(formats[client]) || typeof file.bytes !== 'number' ||
      !Number.isSafeInteger(file.bytes) || file.bytes <= 0
    ) {
      throw new Error('Invalid installer metadata');
    }
    const fileVersion = file.version ?? version;
    if (typeof fileVersion !== 'string' || !/^\d+\.\d+\.\d+$/.test(fileVersion)) {
      throw new Error('Invalid installer version');
    }
    return { client, version: fileVersion, url: '/downloads/' + file.name, bytes: file.bytes, available: false };
  });
  return { version, installers };
}

export async function loadDownloads(signal: AbortSignal): Promise<Downloads> {
  const options = { signal, cache: 'no-store', redirect: 'error' } as const;
  const response = await fetch('/downloads/manifest.json', options);
  if (!response.ok) throw new Error('Download manifest unavailable');
  const downloads = parseDownloads(await response.json());
  // The existing Nginx SPA fallback returns index.html with HTTP 200 for missing files.
  await Promise.all(
    downloads.installers.map(async (file) => {
      // A failed or timed-out probe only disables the affected platform.
      const head = await fetch(file.url, { ...options, method: 'HEAD' }).catch(() => null);
      file.available = !!head?.ok &&
        !head.headers.get('content-type')?.toLowerCase().includes('text/html') &&
        Number(head.headers.get('content-length')) === file.bytes;
    })
  );
  return downloads;
}
