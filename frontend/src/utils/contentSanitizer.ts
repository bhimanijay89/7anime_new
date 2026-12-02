/**
 * Centralized, dependency-free HTML content sanitizer and rich-text parser.
 *
 * Designed to run identically in Browser, SSR, and Node test runtimes without
 * relying on `dangerouslySetInnerHTML`. Only explicitly safe formatting nodes
 * (`p`, `br`, `em`, `strong`, `u`) are preserved; dangerous tags (`script`,
 * `style`, `iframe`, `object`, `embed`, `svg`, `math`), attributes, event
 * handlers, and unsafe URL schemes are stripped completely.
 */

export type RichInlineNode =
  | { type: 'text'; value: string }
  | { type: 'break' }
  | { type: 'mark'; tag: 'em' | 'strong' | 'u'; children: RichInlineNode[] };

export interface RichParagraph {
  children: RichInlineNode[];
}

export interface ParsedRichText {
  paragraphs: RichParagraph[];
  plainText: string;
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  '#039': "'",
  '#39': "'",
  nbsp: ' ',
  ndash: '\u2013',
  mdash: '\u2014',
  hellip: '\u2026',
  lsquo: '\u2018',
  rsquo: '\u2019',
  ldquo: '\u201c',
  rdquo: '\u201d',
  copy: '\u00a9',
  reg: '\u00ae',
  trade: '\u2122',
  times: '\u00d7',
  middot: '\u00b7',
  hearts: '\u2665',
  starf: '\u2605',
};

const DROP_SUBTREE_TAGS = new Set([
  'script',
  'style',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'noscript',
  'template',
  'svg',
  'math',
  'head',
  'title',
  'textarea',
  'select',
]);

const INLINE_FORMAT_MAP: Record<string, 'em' | 'strong' | 'u'> = {
  i: 'em',
  em: 'em',
  b: 'strong',
  strong: 'strong',
  u: 'u',
};

const BLOCK_SEPARATOR_TAGS = new Set([
  'p',
  'div',
  'section',
  'article',
  'header',
  'footer',
  'aside',
  'blockquote',
  'pre',
  'ul',
  'ol',
  'li',
  'dl',
  'dt',
  'dd',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'tr',
  'hr',
]);

const ENTITY_RE = /&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]+);/g;

function decodeSinglePass(input: string): string {
  return input.replace(ENTITY_RE, (full, rawKey: string) => {
    const key = rawKey.toLowerCase();
    if (key.startsWith('#x')) {
      const code = Number.parseInt(key.slice(2), 16);
      return safeFromCodePoint(code, full);
    }
    if (key.startsWith('#')) {
      const code = Number.parseInt(key.slice(1), 10);
      return safeFromCodePoint(code, full);
    }
    return NAMED_ENTITIES[key] ?? full;
  });
}

function safeFromCodePoint(code: number, fallback: string): string {
  if (!Number.isInteger(code) || code <= 0 || code > 0x10ffff) {
    return fallback;
  }
  // Ignore invalid UTF-16 surrogates and C0 control characters other than whitespace.
  if (code >= 0xd800 && code <= 0xdfff) return fallback;
  if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) {
    return '';
  }
  try {
    return String.fromCodePoint(code);
  } catch {
    return fallback;
  }
}

/**
 * Decodes HTML entities safely, unwrapping double/triple-escaped markup entities
 * (such as `&amp;lt;br&amp;gt;` or `&lt;i&gt;`) when present.
 */
export function decodeHtmlEntities(raw?: string | null): string {
  if (!raw) return '';
  let current = String(raw);
  for (let pass = 0; pass < 3; pass++) {
    const next = decodeSinglePass(current);
    if (next === current) break;
    current = next;
  }
  return current;
}

/**
 * Strips comments and entire subtrees of dangerous executable elements
 * before inline tokenization.
 */
function stripDangerousSubtrees(html: string): string {
  // Remove HTML comments
  let cleaned = html.replace(/<!--[\s\S]*?(-->|$)/g, '');

  // Iteratively strip dangerous element blocks (including unclosed trailing blocks)
  const dangerousNames = Array.from(DROP_SUBTREE_TAGS).join('|');
  const pairedRe = new RegExp(
    `<(${dangerousNames})(?:\\s[^>]*?)?>[\\s\\S]*?<\\/\\1\\s*>`,
    'gi'
  );
  const openOrVoidRe = new RegExp(
    `<(${dangerousNames})(?:\\s[^>]*?)?(?:\\/?)>[\\s\\S]*$`,
    'gi'
  );

  for (let i = 0; i < 4; i++) {
    const prev = cleaned;
    cleaned = cleaned.replace(pairedRe, ' ');
    if (cleaned === prev) break;
  }
  cleaned = cleaned.replace(openOrVoidRe, '');
  return cleaned;
}

type Token =
  | { kind: 'text'; text: string }
  | { kind: 'br' }
  | { kind: 'parabreak' }
  | { kind: 'open'; tag: 'em' | 'strong' | 'u' }
  | { kind: 'close'; tag: 'em' | 'strong' | 'u' };

// Matches valid HTML opening/closing/self-closing tags without eating expressions like "3 < 5".
const TAG_RE = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)(?:\s+(?:"[^"]*"|'[^']*'|[^>"'])*)?\s*(\/?)>/g;

function tokenizeRichInput(raw: string): Token[] {
  const decoded = decodeHtmlEntities(raw)
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ');
  const stripped = stripDangerousSubtrees(decoded);

  const tokens: Token[] = [];
  let cursor = 0;
  TAG_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = TAG_RE.exec(stripped)) !== null) {
    if (match.index > cursor) {
      pushTextAndNewlines(tokens, stripped.slice(cursor, match.index));
    }

    const isClosing = match[1] === '/';
    const tagName = match[2].toLowerCase();

    if (tagName === 'br' && !isClosing) {
      tokens.push({ kind: 'br' });
    } else if (INLINE_FORMAT_MAP[tagName]) {
      const mapped = INLINE_FORMAT_MAP[tagName];
      tokens.push({ kind: isClosing ? 'close' : 'open', tag: mapped });
    } else if (BLOCK_SEPARATOR_TAGS.has(tagName)) {
      tokens.push({ kind: 'parabreak' });
    } else if (tagName === 'td' || tagName === 'th') {
      tokens.push({ kind: 'text', text: ' ' });
    }
    // Any other tag (span, a, img, font, etc.): omit tag wrapper, preserve inner text cleanly.

    cursor = match.index + match[0].length;
  }

  if (cursor < stripped.length) {
    pushTextAndNewlines(tokens, stripped.slice(cursor));
  }

  return tokens;
}

function pushTextAndNewlines(tokens: Token[], segment: string): void {
  if (!segment) return;
  const parts = segment.split(/(\n+)/);
  for (const part of parts) {
    if (!part) continue;
    if (part.startsWith('\n')) {
      const nlCount = part.length;
      if (nlCount >= 2) {
        tokens.push({ kind: 'parabreak' });
      } else {
        tokens.push({ kind: 'br' });
      }
    } else {
      const collapsed = part.replace(/[ \t]+/g, ' ');
      if (collapsed) {
        tokens.push({ kind: 'text', text: collapsed });
      }
    }
  }
}

/**
 * Coalesces consecutive `<br>` tokens into paragraph breaks when 2+ breaks appear
 * in sequence, trims leading/trailing blank edges inside paragraphs, and
 * balances inline format marks.
 */
function buildParagraphsFromTokens(tokens: Token[]): RichParagraph[] {
  const paragraphs: RichParagraph[] = [];

  type Frame = {
    tag: 'em' | 'strong' | 'u' | 'root';
    children: RichInlineNode[];
  };

  let stack: Frame[] = [{ tag: 'root', children: [] }];
  let consecutiveBreaks = 0;

  const commitParagraph = () => {
    while (stack.length > 1) {
      const top = stack.pop()!;
      if (top.children.length > 0) {
        stack[stack.length - 1].children.push({
          type: 'mark',
          tag: top.tag as 'em' | 'strong' | 'u',
          children: top.children,
        });
      }
    }
    const trimmed = trimParagraphNodes(stack[0].children);
    if (trimmed.length > 0) {
      paragraphs.push({ children: trimmed });
    }
    stack = [{ tag: 'root', children: [] }];
    consecutiveBreaks = 0;
  };

  const reopenTags = (activeTags: Array<'em' | 'strong' | 'u'>) => {
    for (const tag of activeTags) {
      stack.push({ tag, children: [] });
    }
  };

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];

    if (tok.kind === 'parabreak') {
      const activeTags = stack
        .slice(1)
        .map((f) => f.tag as 'em' | 'strong' | 'u');
      commitParagraph();
      reopenTags(activeTags);
      continue;
    }

    if (tok.kind === 'br') {
      // Collapse pure whitespace between consecutive <br> tags (e.g. "<br>\n<br>" or "<br> <br>")
      consecutiveBreaks += 1;
      if (consecutiveBreaks === 1) {
        stack[stack.length - 1].children.push({ type: 'break' });
      } else if (consecutiveBreaks >= 2) {
        // Remove the pending break before splitting into a real paragraph break
        const topChildren = stack[stack.length - 1].children;
        while (
          topChildren.length > 0 &&
          (topChildren[topChildren.length - 1].type === 'break' ||
            (topChildren[topChildren.length - 1].type === 'text' &&
              !(topChildren[topChildren.length - 1] as { value: string }).value.trim()))
        ) {
          topChildren.pop();
        }
        const activeTags = stack
          .slice(1)
          .map((f) => f.tag as 'em' | 'strong' | 'u');
        commitParagraph();
        reopenTags(activeTags);
      }
      continue;
    }

    if (tok.kind === 'open') {
      // Avoid redundant nested duplicate mark tags (e.g., <i><i>x</i></i>)
      const alreadyOpen = stack.some((f) => f.tag === tok.tag);
      if (!alreadyOpen && stack.length < 8) {
        stack.push({ tag: tok.tag, children: [] });
      }
      continue;
    }

    if (tok.kind === 'close') {
      // Find matching open tag in stack
      let foundIdx = -1;
      for (let s = stack.length - 1; s >= 1; s--) {
        if (stack[s].tag === tok.tag) {
          foundIdx = s;
          break;
        }
      }
      if (foundIdx === -1) continue;

      // Close up to foundIdx (and gracefully rebalance misnested inner tags)
      const displaced: Array<'em' | 'strong' | 'u'> = [];
      while (stack.length > foundIdx) {
        const frame = stack.pop()!;
        const frameTag = frame.tag as 'em' | 'strong' | 'u';
        if (frame.children.length > 0) {
          stack[stack.length - 1].children.push({
            type: 'mark',
            tag: frameTag,
            children: frame.children,
          });
        }
        if (stack.length > foundIdx) {
          displaced.unshift(frameTag);
        }
      }
      for (const reTag of displaced) {
        stack.push({ tag: reTag, children: [] });
      }
      continue;
    }

    // tok.kind === 'text'
    const onlySpaces = !tok.text.trim();
    if (onlySpaces && consecutiveBreaks > 0) {
      // Ignore stray spaces immediately after <br> (e.g., "<br> <i>Kimi no Na wa.</i>")
      continue;
    }

    if (!onlySpaces) {
      consecutiveBreaks = 0;
    }

    const target = stack[stack.length - 1].children;
    const prev = target[target.length - 1];
    if (prev && prev.type === 'text') {
      const merged = `${prev.value}${tok.text}`.replace(/[ \t]{2,}/g, ' ');
      prev.value = merged;
    } else {
      target.push({ type: 'text', value: tok.text });
    }
  }

  commitParagraph();
  return paragraphs;
}

function hasVisibleContent(nodes: RichInlineNode[]): boolean {
  for (const node of nodes) {
    if (node.type === 'text' && node.value.trim().length > 0) return true;
    if (node.type === 'mark' && hasVisibleContent(node.children)) return true;
  }
  return false;
}

function trimParagraphNodes(nodes: RichInlineNode[]): RichInlineNode[] {
  if (!hasVisibleContent(nodes)) return [];

  const cloned = [...nodes];
  // Trim leading breaks & whitespace
  while (cloned.length > 0) {
    const first = cloned[0];
    if (first.type === 'break') {
      cloned.shift();
      continue;
    }
    if (first.type === 'text') {
      const trimmed = first.value.replace(/^[ \t]+/, '');
      if (!trimmed) {
        cloned.shift();
        continue;
      }
      cloned[0] = { type: 'text', value: trimmed };
    }
    break;
  }

  // Trim trailing breaks & whitespace
  while (cloned.length > 0) {
    const last = cloned[cloned.length - 1];
    if (last.type === 'break') {
      cloned.pop();
      continue;
    }
    if (last.type === 'text') {
      const trimmed = last.value.replace(/[ \t]+$/, '');
      if (!trimmed) {
        cloned.pop();
        continue;
      }
      cloned[cloned.length - 1] = { type: 'text', value: trimmed };
    }
    break;
  }

  return cloned;
}

function flattenInlineToText(nodes: RichInlineNode[]): string {
  let out = '';
  for (const node of nodes) {
    if (node.type === 'text') {
      out += node.value;
    } else if (node.type === 'break') {
      out += '\n';
    } else {
      out += flattenInlineToText(node.children);
    }
  }
  return out;
}

/**
 * Parses potentially raw, HTML-encoded, or plain text content into safe
 * structured paragraphs plus a normalized plain-text representation.
 */
export function parseRichText(raw?: string | null): ParsedRichText {
  if (!raw || typeof raw !== 'string') {
    return { paragraphs: [], plainText: '' };
  }

  const tokens = tokenizeRichInput(raw);
  const paragraphs = buildParagraphsFromTokens(tokens);
  const plainText = paragraphs
    .map((p) =>
      flattenInlineToText(p.children)
        .replace(/[ \t]*\n[ \t]*/g, '\n')
        .trim()
    )
    .filter(Boolean)
    .join('\n\n');

  return { paragraphs, plainText };
}

function serializeNodesToSafeHtml(nodes: RichInlineNode[]): string {
  let html = '';
  for (const node of nodes) {
    if (node.type === 'text') {
      html += escapeMinimalHtml(node.value);
    } else if (node.type === 'break') {
      html += '<br>';
    } else {
      const inner = serializeNodesToSafeHtml(node.children);
      if (inner) {
        html += `<${node.tag}>${inner}</${node.tag}>`;
      }
    }
  }
  return html;
}

function escapeMinimalHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Normalizes a raw HTML/entity description into clean, safe rich HTML preserving
 * only `<br>`, `<em>`, `<strong>`, and `<u>` formatting with paragraph breaks.
 */
export function normalizeRichHtml(raw?: string | null): string {
  const { paragraphs } = parseRichText(raw);
  if (paragraphs.length === 0) return '';
  return paragraphs
    .map((p) => serializeNodesToSafeHtml(p.children))
    .filter(Boolean)
    .join('<br><br>');
}

/**
 * Converts HTML / entity-encoded content to clean, readable plain text for
 * attributes (`title`, `aria-label`), metadata tags, search, and length checks.
 */
export function toPlainText(raw?: string | null, singleLine = false): string {
  const { plainText } = parseRichText(raw);
  if (!plainText) return '';
  if (!singleLine) return plainText;
  return plainText.replace(/\s+/g, ' ').trim();
}
