export type InlineToken =
  | { type: 'text'; value: string }
  | { type: 'code'; value: string }
  | { type: 'strong'; value: string }
  | { type: 'wikilink'; value: string }
  | { type: 'link'; label: string; href: string }
  | { type: 'local-link'; label: string; path: string }
  | { type: 'tag'; tag: string; raw: string };

const SAFE_EXTERNAL_RE = /^(https?:\/\/|mailto:)/i;
const LOCAL_PATH_RE = /^(\/|~\/|\.\.?\/|[a-zA-Z]:[\\/]|file:\/\/)/;
const TRAILING_PUNCT_RE = /[.,;:!?'"\]。，、；：！？》】」』]+$/;

/**
 * Strips trailing punctuation and unmatched closing parentheses from bare URLs
 * so text like `看 https://example.com/a），很好` keeps a clean href.
 */
function trimBareUrl(rawUrl: string): { url: string; trailing: string } {
  let url = rawUrl;
  let trailing = '';

  while (url.length > 0) {
    const punctMatch = url.match(TRAILING_PUNCT_RE);
    if (punctMatch) {
      trailing = punctMatch[0] + trailing;
      url = url.slice(0, -punctMatch[0].length);
      continue;
    }
    if (url.endsWith(')') || url.endsWith('）')) {
      const openCount = (url.match(/\(/g) ?? []).length;
      const closeCount = (url.match(/\)/g) ?? []).length;
      if (url.endsWith('）') || closeCount > openCount) {
        trailing = url.slice(-1) + trailing;
        url = url.slice(0, -1);
        continue;
      }
    }
    break;
  }

  return { url, trailing };
}

/**
 * Parses inline Markdown tokens with priority:
 * 1. Inline code (`...`)
 * 2. Markdown links ([label](target)) — supports one level of balanced parens in URL
 * 3. Bold (**...**)
 * 4. Wikilinks ([[...]])
 * 5. Bare URLs (http://... / https://...) with trailing punctuation cleanup
 * 6. Tags (#tag)
 */
export function parseInlineTokens(text: string): InlineToken[] {
  if (!text) return [];

  const tokenRe =
    /(`[^`]+`|\[([^\]]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)|\*\*([^*]+)\*\*|\[\[([^\]]+)\]\]|https?:\/\/[^\s<>\u3000-\u303F\uFF00-\uFFEF\u4E00-\u9FFF]+|#[\p{L}\p{N}_/-]+)/gu;

  const tokens: InlineToken[] = [];
  let lastIdx = 0;

  const pushText = (val: string) => {
    if (!val) return;
    const prev = tokens[tokens.length - 1];
    if (prev && prev.type === 'text') {
      prev.value += val;
    } else {
      tokens.push({ type: 'text', value: val });
    }
  };

  for (const match of text.matchAll(tokenRe)) {
    const idx = match.index ?? 0;
    if (idx > lastIdx) {
      pushText(text.slice(lastIdx, idx));
    }

    const raw = match[0];
    const mdLinkLabel = match[2];
    const mdLinkTarget = match[3];
    const boldInner = match[4];
    const wikiInner = match[5];

    if (raw.startsWith('`') && raw.endsWith('`')) {
      tokens.push({ type: 'code', value: raw.slice(1, -1) });
    } else if (mdLinkLabel !== undefined && mdLinkTarget !== undefined) {
      const target = mdLinkTarget.trim();
      if (SAFE_EXTERNAL_RE.test(target)) {
        tokens.push({ type: 'link', label: mdLinkLabel, href: target });
      } else if (LOCAL_PATH_RE.test(target)) {
        tokens.push({ type: 'local-link', label: mdLinkLabel, path: target });
      } else {
        // Reject unsafe protocols like javascript: by rendering plain text
        pushText(raw);
      }
    } else if (boldInner !== undefined) {
      tokens.push({ type: 'strong', value: boldInner });
    } else if (wikiInner !== undefined) {
      tokens.push({ type: 'wikilink', value: wikiInner });
    } else if (raw.startsWith('http://') || raw.startsWith('https://')) {
      const { url, trailing } = trimBareUrl(raw);
      if (url.length > 'https://'.length) {
        tokens.push({ type: 'link', label: url, href: url });
        pushText(trailing);
      } else {
        pushText(raw);
      }
    } else if (raw.startsWith('#')) {
      tokens.push({ type: 'tag', tag: raw.slice(1), raw });
    } else {
      pushText(raw);
    }

    lastIdx = idx + raw.length;
  }

  if (lastIdx < text.length) {
    pushText(text.slice(lastIdx));
  }

  return tokens;
}

const SINGLE_HTTP_URL_RE = /^https?:\/\/\S+$/;

/**
 * If the user selected non-empty text and pasted a clean http(s) URL,
 * automatically wraps it into `[selectedText](url)` like Logseq/Typora.
 */
export function wrapSelectionWithPastedUrl(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  pastedText: string
): { nextValue: string; nextCursor: number } | null {
  if (selectionEnd <= selectionStart) return null;
  const trimmedUrl = pastedText.trim();
  if (!SINGLE_HTTP_URL_RE.test(trimmedUrl)) return null;

  const selected = value.slice(selectionStart, selectionEnd);
  if (!selected.trim() || selected.includes('\n')) return null;
  // Don't double-wrap if selection itself is already a URL
  if (SINGLE_HTTP_URL_RE.test(selected.trim())) return null;

  const wrapped = `[${selected}](${trimmedUrl})`;
  const nextValue =
    value.slice(0, selectionStart) + wrapped + value.slice(selectionEnd);
  return {
    nextValue,
    nextCursor: selectionStart + wrapped.length,
  };
}
