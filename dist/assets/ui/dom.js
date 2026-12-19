// Tiny DOM builder. All text goes through textContent; no innerHTML with untrusted data.
                                                                         
                                                                                          
export function h(tag        , attrs        = {}, ...children         )              {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v                 );
    else if (k === 'class') el.className = String(v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  append(el, children);
  return el;
}
function append(el      , children         )       {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
}
export function mount(target             , ...children         )       {
  target.replaceChildren();
  append(target, children);
}
export const short = (s        , n = 6)         => (s.length > 2 * n + 2 ? `${s.slice(0, n + 2)}…${s.slice(-n)}` : s);
export function copyButton(value        , label = 'Copy')              {
  const btn = h('button', { type: 'button', class: 'btn btn-quiet btn-sm', 'aria-label': `${label}: ${value}` }, label)                     ;
  btn.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(value); btn.textContent = 'Copied'; } catch { btn.textContent = 'Copy failed'; }
    setTimeout(() => { btn.textContent = label; }, 1600);
  });
  return btn;
}
export function mono(value        , full = false)              {
  return h('code', { class: full ? 'hash hash-full' : 'hash', title: value }, full ? value : short(value));
}
export function addressEl(addr        )              {
  return h('code', { class: 'hash', title: addr }, short(addr, 4));
}
export function status(kind                                  , ...children         )              {
  return h('div', { class: `note note-${kind}`, role: kind === 'error' ? 'alert' : 'status' }, ...children);
}
export function loading(text = 'Loading from Sepolia…')              {
  return h('p', { class: 'muted', role: 'status', 'aria-live': 'polite' }, text);
}
export function fmtTime(ts        )         {
  if (!ts) return 'unknown';
  return new Date(Number(ts) * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}


//# sourceURL=ui/dom.ts