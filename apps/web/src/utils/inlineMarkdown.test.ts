import { describe, expect, it } from 'vitest';
import {
  parseInlineTokens,
  splitInlineImages,
  wrapSelectionWithPastedUrl,
} from './inlineMarkdown';

describe('inlineMarkdown parser', () => {
  it('renders standard [label](url) links showing only label', () => {
    const tokens = parseInlineTokens(
      '参看[设计文档](https://example.com/docs/1?a=1#sec)继续推进'
    );
    expect(tokens).toEqual([
      { type: 'text', value: '参看' },
      {
        type: 'link',
        label: '设计文档',
        href: 'https://example.com/docs/1?a=1#sec',
      },
      { type: 'text', value: '继续推进' },
    ]);
  });

  it('supports balanced parentheses inside Markdown link URLs', () => {
    const tokens = parseInlineTokens(
      '[Wiki](https://en.wikipedia.org/wiki/Foo_(bar))'
    );
    expect(tokens).toEqual([
      {
        type: 'link',
        label: 'Wiki',
        href: 'https://en.wikipedia.org/wiki/Foo_(bar)',
      },
    ]);
  });

  it('parses local file path links cleanly without exposing raw path', () => {
    const tokens = parseInlineTokens(
      '见[QA报告](/home/user/docs/report.md)和[笔记](~/notes/a.md)'
    );
    expect(tokens).toEqual([
      { type: 'text', value: '见' },
      { type: 'local-link', label: 'QA报告', path: '/home/user/docs/report.md' },
      { type: 'text', value: '和' },
      { type: 'local-link', label: '笔记', path: '~/notes/a.md' },
    ]);
  });

  it('rejects unsafe javascript: links as plain text', () => {
    const tokens = parseInlineTokens('[点击](javascript:alert(1))');
    expect(tokens).toEqual([{ type: 'text', value: '[点击](javascript:alert(1))' }]);
  });

  it('strips trailing Chinese and ASCII punctuation from bare URLs', () => {
    const tokens = parseInlineTokens('参考（https://example.com/a/b），另外见 https://foo.bar/c。');
    expect(tokens).toEqual([
      { type: 'text', value: '参考（' },
      { type: 'link', label: 'https://example.com/a/b', href: 'https://example.com/a/b' },
      { type: 'text', value: '），另外见 ' },
      { type: 'link', label: 'https://foo.bar/c', href: 'https://foo.bar/c' },
      { type: 'text', value: '。' },
    ]);
  });

  it('wraps selected text when pasting a URL', () => {
    const res = wrapSelectionWithPastedUrl(
      '查看接口文档说明',
      2,
      6,
      'https://example.com/api'
    );
    expect(res).toEqual({
      nextValue: '查看[接口文档](https://example.com/api)说明',
      nextCursor: 2 + '[接口文档](https://example.com/api)'.length,
    });
  });

  it('does not wrap when clipboard is not a URL', () => {
    const res = wrapSelectionWithPastedUrl('查看接口文档', 2, 6, '普通文字');
    expect(res).toBeNull();
  });
});

describe('Markdown image tokens', () => {
  it('keeps surrounding Markdown links and accepts labeled image URLs with balanced parentheses', () => {
    expect(splitInlineImages('见[文档](https://docs.example) ![构建图](https://example.com/build_(1).png "结果")')).toEqual([
      { type: 'text', text: '见[文档](https://docs.example) ' },
      {
        type: 'image',
        image: {
          alt: '构建图',
          source: 'https://example.com/build_(1).png',
          previewUrl: 'https://example.com/build_(1).png',
          title: '结果',
          kind: 'remote',
        },
      },
    ]);
  });

  it('allows raster data, leaves local images as references, and never loads unsafe schemes', () => {
    const parts = splitInlineImages(
      '![截图](data:image/png;base64,AA==) ![](../assets/chart.png) ![[图.png|示意图]] ' +
      '![SVG](data:image/svg+xml;base64,AA==) ![不安全](javascript:alert(1))'
    ).filter((part) => part.type === 'image');
    expect(parts.map(({ image }) => [image.kind, image.previewUrl, image.alt])).toEqual([
      ['data', 'data:image/png;base64,AA==', '截图'],
      ['local', undefined, ''],
      ['local', undefined, '示意图'],
      ['unsupported', undefined, 'SVG'],
      ['unsupported', undefined, '不安全'],
    ]);
  });

  it('does not render an image inside inline code or after an escaped exclamation point', () => {
    const text = '\x60![图](https://example.com/x.png)\x60 \\![图](https://example.com/x.png)';
    expect(splitInlineImages(text)).toEqual([{ type: 'text', text }]);
  });
});
