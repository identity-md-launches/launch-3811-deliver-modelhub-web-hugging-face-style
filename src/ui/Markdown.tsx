import ReactMarkdown from 'react-markdown';
import type { Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { ReactNode } from 'react';

/** Untrusted README text. Rendering never retrieves any referenced resource. */
export interface MarkdownProps {
  readonly children: string;
  readonly className?: string;
}

function safeUrl(value: string): string | undefined {
  if (/[\u0000-\u0020\u007f-\u009f\\]/u.test(value) || /%(?![\da-f]{2})/i.test(value)) return undefined;
  if (!/^(?:https:\/\/|ipfs:\/\/|ar:\/\/|mailto:)/i.test(value)) return undefined;
  try {
    if (/[\u0000-\u001f\u007f-\u009f\\]/u.test(decodeURIComponent(value))) return undefined;
    const url = new URL(value);
    if (url.username || url.password) return undefined;
    if (url.protocol === 'mailto:') return url.pathname && !value.slice(7).startsWith('//') ? value : undefined;
    return url.hostname ? value : undefined;
  } catch {
    return undefined;
  }
}

function SafeLink({ href, children, title }: { href?: string; children: ReactNode; title?: string }) {
  const safe = href ? safeUrl(href) : undefined;
  return safe ? (
    <a href={safe} title={title} target="_blank" rel="noopener noreferrer">
      {children}{' '}<span className="ui-sr-only">(opens in a new tab)</span>
    </a>
  ) : <span className="ui-blocked-link">{children}</span>;
}

interface ElementShape {
  type: string;
  tagName?: string;
  children?: readonly ElementShape[];
}

function containsImage(node: ElementShape): boolean {
  return node.tagName === 'img' || (node.children?.some(containsImage) ?? false);
}

const components: Components = {
  a({ href, children, title, node }) {
    // Linked images would otherwise produce nested anchors when replaced.
    if (node && containsImage(node)) {
      return <span className="ui-linked-image">{children} (<SafeLink href={href}>linked destination</SafeLink>)</span>;
    }
    return <SafeLink href={href} title={title}>{children}</SafeLink>;
  },
  img({ src, alt, title }) {
    return <SafeLink href={typeof src === 'string' ? src : undefined} title={title}>Image: {alt || 'unnamed image'}</SafeLink>;
  },
  table({ children }) {
    return <div className="ui-table-scroll" role="region" aria-label="Markdown table" tabIndex={0}><table>{children}</table></div>;
  },
  pre({ children }) {
    return <pre tabIndex={0} aria-label="Code block">{children}</pre>;
  },
};

/**
 * GFM Markdown without raw HTML. Only absolute https://, ipfs://, ar:// and
 * nonempty mailto: links survive; credentials, controls, backslashes, relative
 * links, and other schemes are refused. Links open with noopener noreferrer.
 * Every Markdown image becomes a link (or inert text for a refused URL).
 * No caller-supplied plugins or raw-HTML rendering hooks are exposed.
 */
export function Markdown({ children, className = '' }: MarkdownProps) {
  return (
    <div className={`ui-kit ui-markdown ${className}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml urlTransform={safeUrl} components={components}>
        {children}
      </ReactMarkdown>
    </div>
  );
}
