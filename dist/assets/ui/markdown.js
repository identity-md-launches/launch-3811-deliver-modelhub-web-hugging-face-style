// Safe Markdown subset for verified READMEs: headings, paragraphs, lists, code, emphasis, links (http/https/ipfs only).
import { h } from './dom.js';
function inline(text        )                    {
  const out                    = [];
  const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\[[^\]]+\]\([^)\s]+\))/g;
  let last = 0, m                        ;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    if (m[1]) out.push(h('code', {}, t.slice(1, -1)));
    else if (m[2]) out.push(h('strong', {}, t.slice(2, -2)));
    else {
      const lm = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(t)                   ;
      out.push(/^(https?:|ipfs:)/i.test(lm[2]) ? h('a', { href: lm[2], rel: 'noopener noreferrer nofollow', target: '_blank' }, lm[1]) : lm[1]);
    }
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
export function renderMarkdown(src        )              {
  const root = h('div', { class: 'prose' });
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^```/.test(line)) {
      const buf           = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
      i++;
      root.appendChild(h('pre', {}, h('code', {}, buf.join('\n'))));
      continue;
    }
    const hm = /^(#{1,6})\s+(.*)$/.exec(line);
    if (hm) { root.appendChild(h(`h${Math.min(6, hm[1].length + 2)}`, {}, ...inline(hm[2]))); i++; continue; }
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const list = h(ordered ? 'ol' : 'ul', {});
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) list.appendChild(h('li', {}, ...inline(lines[i++].replace(/^\s*([-*]|\d+\.)\s+/, ''))));
      root.appendChild(list);
      continue;
    }
    if (!line.trim()) { i++; continue; }
    const buf           = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|\s*([-*]|\d+\.)\s)/.test(lines[i])) buf.push(lines[i++]);
    root.appendChild(h('p', {}, ...inline(buf.join(' '))));
  }
  return root;
}


//# sourceURL=ui/markdown.ts