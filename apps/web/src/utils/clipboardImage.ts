import { strFromU8 } from 'fflate';

const EMBEDDED_IMAGE_TYPES = new Set([
  'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp',
]);

const MAX_IMAGE_BYTES = 1024 * 1024;
const MAX_BLOCK_BYTES = 3_000_000;

export function getClipboardImage(data: DataTransfer): File | undefined {
  const file = Array.from(data.files).find((item) => item.type.startsWith('image/'));
  if (file) return file;
  for (const item of Array.from(data.items)) {
    if (item.kind !== 'file' || !item.type.startsWith('image/')) continue;
    const image = item.getAsFile();
    if (image) return image;
  }
  return undefined;
}

export async function clipboardImageToMarkdown(file: File): Promise<string> {
  if (!EMBEDDED_IMAGE_TYPES.has(file.type)) {
    throw new Error('请选择 PNG、JPEG、GIF、WebP、AVIF 或 BMP 图片');
  }
  if (file.size === 0 || file.size > MAX_IMAGE_BYTES) {
    throw new Error('图片须小于或等于 1 MiB，可缩小图片后再粘贴，或使用图片网址');
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  return '![图片](data:' + file.type + ';base64,' + btoa(strFromU8(bytes, true)) + ')';
}

export function checkEmbeddedImageBlock(content: string): void {
  if (new TextEncoder().encode(content).byteLength > MAX_BLOCK_BYTES) {
    throw new Error('这条记录中的图片太多，请把图片粘贴到新的条目');
  }
}
