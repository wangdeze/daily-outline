import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ExternalLink, ImageOff, Maximize2, X } from 'lucide-react';
import { getPlatformAdapter } from '../platform/adapter';
import { splitMarkdownBlocks } from '../utils/blockMarkdown';
import { splitInlineImages, type MarkdownImage } from '../utils/inlineMarkdown';
import '../styles/blockMarkdown.css';

interface BlockMarkdownProps {
  text: string;
  renderInline: (text: string) => React.ReactNode;
}

function ImagePreview({ image }: { image: MarkdownImage }) {
  const [failedUrl, setFailedUrl] = useState<string>();
  const [expandedUrl, setExpandedUrl] = useState<string>();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const src = image.previewUrl;
  const failed = Boolean(src && failedUrl === src);
  const expanded = Boolean(src && expandedUrl === src && !failed);
  const label = image.alt || image.title || '图片';

  useEffect(() => {
    const dialog = dialogRef.current;
    if (expanded && dialog && !dialog.open) dialog.showModal();
  }, [expanded]);

  if (!src || failed) {
    return (
      <span className="block-image-fallback">
        <ImageOff size={16} aria-hidden="true" />
        <span className="block-image-details">
          <span>{label}</span>
          <span data-block-copy-ignore className="block-image-note">
            {failed ? '无法加载图片' : image.kind === 'local' ? '本地图片引用' : '无法预览该图片地址'}
          </span>
          {image.kind === 'local' && <code>{image.source}</code>}
        </span>
        {image.kind === 'remote' && src && (
          <button
            type="button"
            className="block-image-control"
            data-block-copy-ignore
            title="在浏览器打开原图"
            aria-label="在浏览器打开原图"
            onClick={(event) => {
              event.stopPropagation();
              void getPlatformAdapter().openExternalUrl(src);
            }}
          >
            <ExternalLink size={15} aria-hidden="true" />
          </button>
        )}
      </span>
    );
  }

  return (
    <>
      <button
        type="button"
        className="block-image-preview"
        title={image.title || '查看大图'}
        aria-label={image.alt ? '查看大图：' + image.alt : '查看大图'}
        data-block-copy-ignore
        onClick={(event) => {
          event.stopPropagation();
          setExpandedUrl(src);
        }}
      >
        <img
          src={src}
          alt={image.alt}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailedUrl(src)}
        />
        <span className="block-image-expand">
          <Maximize2 size={14} aria-hidden="true" />
        </span>
      </button>
      {expanded && createPortal(
        <dialog
          ref={dialogRef}
          className="block-image-dialog"
          aria-label={label}
          onClose={() => setExpandedUrl(undefined)}
          onClick={(event) => {
            event.stopPropagation();
            if (event.target === event.currentTarget) event.currentTarget.close();
          }}
          onKeyDown={(event) => event.stopPropagation()}
        >
          <div className="block-image-dialog-inner">
            <div className="block-image-dialog-top">
              <span>{label}</span>
              {image.kind === 'remote' && (
                <button
                  type="button"
                  className="block-image-control"
                  title="在浏览器打开原图"
                  aria-label="在浏览器打开原图"
                  onClick={() => void getPlatformAdapter().openExternalUrl(src)}
                >
                  <ExternalLink size={17} aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                className="block-image-control"
                title="关闭图片预览"
                aria-label="关闭图片预览"
                onClick={() => dialogRef.current?.close()}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <img src={src} alt={image.alt} referrerPolicy="no-referrer" />
          </div>
        </dialog>,
        document.body
      )}
    </>
  );
}

export function BlockMarkdown({ text, renderInline }: BlockMarkdownProps) {
  const renderContent = (value: string) => {
    if (!value.includes('![')) return renderInline(value);
    return splitInlineImages(value).map((part, index) =>
      part.type === 'text'
        ? <React.Fragment key={index}>{renderInline(part.text)}</React.Fragment>
        : <ImagePreview key={index} image={part.image} />
    );
  };

  const parts = splitMarkdownBlocks(text);
  if (parts.length === 1 && parts[0].type === 'text') return <>{renderContent(text)}</>;

  return (
    <div className="block-markdown">
      {parts.map((part, index) => {
        if (part.type === 'text') return <div key={index}>{renderContent(part.text)}</div>;
        if (part.type === 'literal') {
          return <pre key={index} className="block-markdown-literal">{part.text}</pre>;
        }

        return (
          <div
            key={index}
            className="block-table-scroll"
            tabIndex={0}
            role="region"
            aria-label="Markdown 表格，可横向滚动"
          >
            <table className="block-markdown-table">
              <thead>
                <tr>
                  {part.header.map((cell, column) => (
                    <th key={column} scope="col" style={{ textAlign: part.alignment[column] }}>
                      {renderContent(cell)}
                    </th>
                  ))}
                </tr>
              </thead>
              {part.rows.length > 0 && (
                <tbody>
                  {part.rows.map((row, rowIndex) => (
                    <tr key={rowIndex}>
                      {row.map((cell, column) => (
                        <td key={column} style={{ textAlign: part.alignment[column] }}>
                          {renderContent(cell)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              )}
            </table>
          </div>
        );
      })}
    </div>
  );
}
