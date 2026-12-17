import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const destination = process.argv[2];
const { version } = JSON.parse(await readFile(join(root, 'apps/desktop/src-tauri/tauri.conf.json'), 'utf8'));
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Invalid desktop version');
const gradle = await readFile(join(root, 'apps/android/android/app/build.gradle'), 'utf8');
const androidVersion = gradle.match(/^\s*versionName\s+["'](\d+\.\d+\.\d+)["']/m)?.[1];
if (!androidVersion) throw new Error('Invalid Android version');

// Only publish versioned installers. Never recursively copy release/ into the website.
const packages = [
  ['windows', `Daily-Outline_${version}_x64-setup.exe`, 'MZ'],
  ['ubuntu', `daily-outline_${version}_amd64.deb`, '!<arch>\n'],
  ['android', `daily-outline-${androidVersion}-debug.apk`, 'PK\x03\x04'],
];
await mkdir(destination, { mode: 0o755 });
const files = {};
for (const [platform, name, magic] of packages) {
  const contents = await readFile(join(root, 'release', name));
  if (contents.length <= magic.length || !contents.subarray(0, magic.length).equals(Buffer.from(magic))) {
    throw new Error(`Invalid installer: ${name}`);
  }
  await writeFile(join(destination, name), contents);
  files[platform] = { name, bytes: contents.length, version: platform === 'android' ? androidVersion : version };
  console.log(`Including ${name} (${contents.length} bytes)`);
}
await writeFile(join(destination, 'manifest.json'), JSON.stringify({ version, files }, null, 2) + '\n');
