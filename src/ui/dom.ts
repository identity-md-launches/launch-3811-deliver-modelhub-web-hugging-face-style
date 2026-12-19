// Tiny DOM builder. All text goes through textContent; no innerHTML with untrusted data.
type Child = Node | string | number | null | undefined | false | Child[];
type Attrs = Record<string, string | number | boolean | EventListener | null | undefined>;
export function h(tag: string, attrs: Attrs = {}, ...children: Child[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  append(el, children);
  return el;
}
function append(el: Node, children: Child[]): void {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
}
export function mount(target: HTMLElement, ...children: Child[]): void {
  target.replaceChildren();
  append(target, children);
}
export const short = (s: string, n = 6): string => (s.length > 2 * n + 2 ? `${s.slice(0, n + 2)}…${s.slice(-n)}` : s);
export function copyButton(value: string, label = 'Copy'): HTMLElement {
  const btn = h('button', { type: 'button', class: 'btn btn-quiet btn-sm', 'aria-label': `${label}: ${value}` }, label) as HTMLButtonElement;
  btn.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(value); btn.textContent = 'Copied'; } catch { btn.textContent = 'Copy failed'; }
    setTimeout(() => { btn.textContent = label; }, 1600);
  });
  return btn;
}
export function mono(value: string, full = false): HTMLElement {
  return h('code', { class: full ? 'hash hash-full' : 'hash', title: value }, full ? value : short(value));
}
export function addressEl(addr: string): HTMLElement {
  return h('code', { class: 'hash', title: addr }, short(addr, 4));
}
export function status(kind: 'info' | 'warn' | 'error' | 'ok', ...children: Child[]): HTMLElement {
  return h('div', { class: `note note-${kind}`, role: kind === 'error' ? 'alert' : 'status' }, ...children);
}
export function loading(text = 'Loading from Sepolia…'): HTMLElement {
  return h('p', { class: 'muted', role: 'status', 'aria-live': 'polite' }, text);
}
export function fmtTime(ts: bigint): string {
  if (!ts) return 'unknown';
  return new Date(Number(ts) * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}
