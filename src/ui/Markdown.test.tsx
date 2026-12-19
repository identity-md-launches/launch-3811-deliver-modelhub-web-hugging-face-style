import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Markdown } from './index';

const noFetch = vi.fn(() => { throw new Error('Tests must not access the network.'); });
beforeEach(() => {
  vi.stubGlobal('fetch', noFetch);
  vi.spyOn(XMLHttpRequest.prototype, 'open').mockImplementation(() => { throw new Error('Tests must not access the network.'); });
});
afterEach(() => {
  cleanup();
  expect(noFetch).not.toHaveBeenCalled();
  expect(XMLHttpRequest.prototype.open).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe('Markdown content', () => {
  it('renders headings, emphasis, lists, and GFM tables, tasks, and strikethrough', () => {
    const { container } = render(<Markdown>{'# Model card\n\n**Strong** and *emphasis* with ~~removed~~.\n\n- [x] Tested\n- [ ] Pending\n\n| Format | Size |\n| --- | --- |\n| GGUF | 2 GB |'}</Markdown>);
    expect(screen.getByRole('heading', { name: 'Model card', level: 1 })).toBeTruthy();
    expect(container.querySelector('strong')?.textContent).toBe('Strong');
    expect(container.querySelector('em')?.textContent).toBe('emphasis');
    expect(container.querySelector('del')?.textContent).toBe('removed');
    const checkboxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect(checkboxes.map((item) => item.checked)).toEqual([true, false]);
    expect(checkboxes.every((item) => item.disabled)).toBe(true);
    expect(screen.getByRole('table')).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Markdown table' }).tabIndex).toBe(0);
  });

  it('renders script syntax in fenced code as inert, keyboard-reachable text', () => {
    const { container } = render(<Markdown>{'```html\n<script>alert(1)</script>\n```'}</Markdown>);
    expect(container.querySelector('script')).toBeNull();
    expect(screen.getByText('<script>alert(1)</script>')).toBeTruthy();
    expect(screen.getByLabelText('Code block').tabIndex).toBe(0);
  });

  it('supports an empty README without injecting a message or resource', () => {
    const { container } = render(<Markdown>{''}</Markdown>);
    expect(container.textContent).toBe('');
    expect(container.querySelector('img,iframe,script,link')).toBeNull();
  });
});

describe('Markdown URL allowlist', () => {
  it.each([
    'https://models.example/readme?q=a%20b#section',
    'HTTPS://models.example/readme',
    'ipfs://test-cid/README.md',
    'ar://test-transaction-id',
    'mailto:maintainer@example.org?subject=Model%20question',
  ])('allows %s with a protected new browsing context', (href) => {
    render(<Markdown>{`[Documentation](${href})`}</Markdown>);
    const link = screen.getByRole('link', { name: 'Documentation (opens in a new tab)' });
    expect(link.getAttribute('href')).toBe(href);
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it.each([
    'javascript:alert%281%29', 'JaVaScRiPt:alert%281%29', 'vbscript:msgbox%281%29',
    'data:text/html;base64,PHNjcmlwdD4=', 'http://models.example/readme',
    '//models.example/readme', '/local/readme', './README.md', '../README.md', '#section',
    'ftp://models.example/readme', 'file:///local/readme', 'tel:12345', 'blob:https://models.example/id',
    'https://user:password@models.example/readme', 'https://user@models.example',
    'https:models.example', 'https://', 'ipfs:', 'ar:', 'mailto:', 'mailto://models.example',
    'java&#x73;cript:alert%281%29', 'java&#x09;script:alert%281%29', 'javascript&#58;alert%281%29',
    'https://models.example/%zz', 'https://models.example/&#x5c;evil',
    'https://models.example/%0a', 'https://models.example/%5c', 'https://models.example/%ED%A0%80',
  ])('refuses %s as a link while retaining its label', (href) => {
    const { container } = render(<Markdown>{`[Unsafe destination](${href})`}</Markdown>);
    expect(screen.queryByRole('link')).toBeNull();
    expect(container.textContent).toContain('Unsafe destination');
    expect(container.querySelector('[href],[src]')).toBeNull();
  });

  it('filters reference links, GFM autolinks, and image links through the same policy', () => {
    const { container } = render(<Markdown>{'[ref][bad]\n\n[bad]: javascript:alert%281%29\n\nhttp://unsafe.example\n\nhttps://safe.example\n\n![image](data:image/svg+xml;base64,PHN2Zz4=)'}</Markdown>);
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute('href')).toBe('https://safe.example');
    expect(container.querySelector('img')).toBeNull();
  });
});

describe('untrusted HTML and images', () => {
  it.each([
    '<script>alert(document.cookie)</script>',
    '<img src="https://tracker.example/pixel" onerror="alert(1)">',
    '<iframe src="https://tracker.example/"></iframe>',
    '<a href="javascript:alert(1)">Raw link</a>',
    '<svg onload="alert(1)"><foreignObject>payload</foreignObject></svg>',
    '<style>body{display:none}</style><link rel="stylesheet" href="https://tracker.example/a.css">',
    '<form action="https://tracker.example/"><input name="secret"></form>',
    '<div style="background:url(https://tracker.example/pixel)">Raw HTML</div>',
  ])('does not turn raw HTML into executable or fetching elements: %s', (source) => {
    const { container } = render(<Markdown>{source}</Markdown>);
    expect(container.querySelector('script,img,iframe,a,svg,style,link,form,input,[style],[onload],[onerror]')).toBeNull();
    expect(container.querySelectorAll('div')).toHaveLength(1);
  });

  it.each(['https://images.example/model.png', 'ipfs://test-cid/model.png', 'ar://test-id'])('replaces remote image %s with a link, never an img', (src) => {
    const { container } = render(<Markdown>{`![Architecture diagram](${src} "Model diagram")`}</Markdown>);
    const link = screen.getByRole('link', { name: 'Image: Architecture diagram (opens in a new tab)' });
    expect(link.getAttribute('href')).toBe(src);
    expect(link.getAttribute('title')).toBe('Model diagram');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(container.querySelector('img,[src],[srcset]')).toBeNull();
  });

  it('handles an image with no alt text and a reference-style image', () => {
    const { container } = render(<Markdown>{'![](https://images.example/one.png)\n\n![Diagram][image]\n\n[image]: https://images.example/two.png'}</Markdown>);
    expect(screen.getByRole('link', { name: 'Image: unnamed image (opens in a new tab)' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Image: Diagram (opens in a new tab)' })).toBeTruthy();
    expect(container.querySelector('img')).toBeNull();
  });

  it('preserves both image and enclosing link destinations without nesting anchors', () => {
    const { container } = render(<Markdown>{'[![Diagram](https://images.example/diagram.png)](https://models.example/card)'}</Markdown>);
    expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      'https://images.example/diagram.png', 'https://models.example/card',
    ]);
    expect(container.querySelector('a a')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
  });

  it('does not let a linked image bypass the surrounding link filter', () => {
    const { container } = render(<Markdown>{'[![Diagram](https://images.example/diagram.png)](javascript:alert%281%29)'}</Markdown>);
    expect(screen.getAllByRole('link')).toHaveLength(1);
    expect(screen.getByRole('link').getAttribute('href')).toBe('https://images.example/diagram.png');
    expect(container.querySelector('a a')).toBeNull();
  });
});
