import React, { useMemo } from 'react';
import { parseRichText, type RichInlineNode } from '@/src/utils/contentSanitizer';

export interface RichTextProps {
  /** Raw description, synopsis, overview, review body, or plain text */
  text?: string | null;
  /** Optional fallback text rendered if `text` has no visible content */
  fallback?: string;
  /**
   * - `blocks`: renders separated `<p>` paragraphs (ideal for full synopses, expanded blocks, reviews).
   * - `compact`: renders an inline stream inside a single wrapper using `<br />` separators so CSS `-webkit-line-clamp` works accurately across multiple lines.
   * - `inline`: renders inline spans/formatting inside an existing `<p>` or `<span>` without block tags (replaces `<br>` with a single space inside clamped 1–2 line cards when `collapseBreaks` is true).
   */
  mode?: 'blocks' | 'compact' | 'inline';
  /** When true in `compact`/`inline` mode, collapses hard line breaks into spaces for tight card previews */
  collapseBreaks?: boolean;
  /** Wrapper element for `blocks` / `compact` modes (defaults to `div` for blocks, `p` for compact, `span` for inline) */
  as?: 'div' | 'p' | 'span';
  className?: string;
  style?: React.CSSProperties;
}

function renderInlineNodes(
  nodes: RichInlineNode[],
  collapseBreaks: boolean,
  keyPrefix: string
): React.ReactNode[] {
  return nodes.map((node, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (node.type === 'text') {
      return <React.Fragment key={key}>{node.value}</React.Fragment>;
    }
    if (node.type === 'break') {
      return collapseBreaks ? (
        <React.Fragment key={key}> </React.Fragment>
      ) : (
        <br key={key} />
      );
    }
    const children = renderInlineNodes(node.children, collapseBreaks, key);
    if (node.tag === 'em') return <em key={key}>{children}</em>;
    if (node.tag === 'strong') return <strong key={key}>{children}</strong>;
    return <u key={key}>{children}</u>;
  });
}

/**
 * Safely renders external anime synopses, episode overviews, reviews, and text
 * with semantic formatting (`<em>`, `<strong>`, `<u>`, `<br />`, `<p>`) and
 * zero `dangerouslySetInnerHTML` XSS risk.
 */
export const RichText: React.FC<RichTextProps> = ({
  text,
  fallback = '',
  mode = 'blocks',
  collapseBreaks = false,
  as,
  className,
  style,
}) => {
  const parsed = useMemo(() => {
    const primary = parseRichText(text);
    if (primary.paragraphs.length > 0 || !fallback) {
      return primary;
    }
    return parseRichText(fallback);
  }, [text, fallback]);

  if (parsed.paragraphs.length === 0) {
    return null;
  }

  if (mode === 'inline' || mode === 'compact') {
    const Tag = as ?? (mode === 'inline' ? 'span' : 'p');
    return (
      <Tag className={className} style={style}>
        {parsed.paragraphs.map((para, pIdx) => (
          <React.Fragment key={`p-${pIdx}`}>
            {pIdx > 0 && (
              collapseBreaks ? (
                ' '
              ) : (
                <>
                  <br />
                  <br />
                </>
              )
            )}
            {renderInlineNodes(para.children, collapseBreaks, `p-${pIdx}`)}
          </React.Fragment>
        ))}
      </Tag>
    );
  }

  const Wrapper = as ?? 'div';
  const mergedClassName = ['rich-text-blocks', className].filter(Boolean).join(' ');

  return (
    <Wrapper className={mergedClassName} style={style}>
      {parsed.paragraphs.map((para, pIdx) => (
        <p key={`p-${pIdx}`} className="rich-text-blocks__p">
          {renderInlineNodes(para.children, false, `p-${pIdx}`)}
        </p>
      ))}
    </Wrapper>
  );
};
