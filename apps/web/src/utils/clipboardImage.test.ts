import { describe, expect, it } from 'vitest';
import { checkEmbeddedImageBlock, clipboardImageToMarkdown } from './clipboardImage';
import { splitInlineImages } from './inlineMarkdown';

describe('clipboard raster images', () => {
  it('preserves binary bytes as an embedded Markdown image', async () => {
    const file = new File([new Uint8Array([0, 128, 255])], 'image.png', { type: 'image/png' });
    const markdown = await clipboardImageToMarkdown(file);
    expect(splitInlineImages(markdown)).toMatchObject([{
      type: 'image',
      image: { kind: 'data', previewUrl: 'data:image/png;base64,AID/' },
    }]);
  });

  it('rejects unsupported image types and keeps each paste and resulting block within size limits', async () => {
    await expect(clipboardImageToMarkdown(
      new File(['<svg />'], 'image.svg', { type: 'image/svg+xml' })
    )).rejects.toThrow('请选择');
    await expect(clipboardImageToMarkdown(
      new File([new Uint8Array(1024 * 1024 + 1)], 'large.png', { type: 'image/png' })
    )).rejects.toThrow('1 MiB');
    expect(() => checkEmbeddedImageBlock('字'.repeat(1_000_001))).toThrow('新的条目');
  });
});
