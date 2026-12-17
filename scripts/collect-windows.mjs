import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const tauri = join(root, 'apps', 'desktop', 'src-tauri');
const { productName, version } = JSON.parse(await readFile(join(tauri, 'tauri.conf.json'), 'utf8'));
const build = join(tauri, 'target', 'release');
const out = join(root, 'release');
const installer = `${productName}_${version}_${process.arch}-setup.exe`;

await mkdir(out, { recursive: true });
for (const [source, name] of [
  [join(build, 'bundle', 'nsis', installer), installer.replaceAll(' ', '-')],
  [join(build, 'daily-outline.exe'), `daily-outline_${version}_${process.arch}.exe`],
]) {
  const destination = join(out, name);
  await copyFile(source, destination);
  console.log(destination);
}
