import { h, mount, status, loading, addressEl, short } from '../ui/dom.js';
                                                      
import { RELATIONS, RELATION_LABELS } from '../lib/hub.js';
import { navigate } from '../router.js';

                                                                                                 
export function matches(s             , f         )          {
  if (f.relation && s.repo.relation !== f.relation) return false;
  const m = s.manifest?.manifest;
  if (f.format && !m?.builds.some((b) => b.format === f.format)) return false;
  if (f.quantization && !m?.builds.some((b) => (b.quantization ?? 'none') === f.quantization)) return false;
  if (f.vram !== '') {
    const cap = Number(f.vram);
    if (!m) return false;
    if (m.hardware.minVramGb !== null && m.hardware.minVramGb > cap) return false;
  }
  return true;
}

export function slugLine(slug        , owner        )              {
  return h('span', { class: 'slug-line' },
    h('span', { class: 'slug' }, slug || '(no slug)'),
    h('span', { class: 'tag tag-warn', title: 'The registry has no admin. Slugs are first-come and prove nothing about who made the model.' }, 'registry: ownerless'),
    h('span', { class: 'owner' }, 'owner ', addressEl(owner)));
}

export function searchForm(hub     , initial = '')              {
  const input = h('input', { id: 'q', name: 'q', type: 'search', autocomplete: 'off', spellcheck: 'false', placeholder: 'org/model, repoId or commit hash', value: initial, 'aria-describedby': 'q-help' })                    ;
  const msg = h('p', { id: 'q-help', class: 'help', 'aria-live': 'polite' }, 'Slugs are first-come names. Check the owner address, not the name.');
  const btn = h('button', { type: 'submit', class: 'btn btn-primary' }, 'Search')                     ;
  const form = h('form', { class: 'search', role: 'search' },
    h('label', { for: 'q', class: 'label' }, 'Find a model'),
    h('div', { class: 'search-row' }, input, btn), msg)                   ;
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const q = input.value.trim();
    if (!q) { msg.textContent = 'Enter a slug, a repoId or a commit hash.'; input.focus(); return; }
    btn.disabled = true; msg.textContent = 'Looking up…';
    try {
      const hit = await hub.lookup(q);
      if (!hit) { msg.textContent = `No repo or commit matches “${q}” in this registry.`; input.focus(); return; }
      navigate(`/repo/${hit.repoId}${hit.commit ? `?commit=${hit.commit}` : ''}`);
    } catch (e) { msg.textContent = `Lookup failed: ${(e         ).message}`; }
    finally { btn.disabled = false; }
  });
  return form;
}

const PAGE = 24;
export async function renderExplorer(root             , hub     )                {
  const loaded                = [];
  const filters          = { relation: '', format: '', quantization: '', vram: '' };
  let total = 0n;
  const list = h('ul', { class: 'repo-list', 'aria-live': 'polite' });
  const count = h('p', { class: 'muted', role: 'status' });
  const more = h('button', { type: 'button', class: 'btn' }, 'Load more')                     ;
  const relSel = select('f-rel', 'Relation', ['', ...RELATIONS], (v) => { filters.relation = v; draw(); });
  const fmtSel = select('f-fmt', 'Format', [''], (v) => { filters.format = v; draw(); });
  const qSel = select('f-q', 'Quantization', [''], (v) => { filters.quantization = v; draw(); });
  const vram = h('input', { id: 'f-vram', type: 'number', min: '0', step: '1', inputmode: 'numeric', placeholder: 'any' })                    ;
  vram.addEventListener('input', () => { filters.vram = vram.value; draw(); });

  mount(root,
    h('section', { class: 'intro' },
      h('h1', {}, 'Browse open model weights'),
      h('p', { class: 'lede' }, 'A read-only hub for the ModelHub registry on Ethereum Sepolia. No wallet, no account, no server.'),
      searchForm(hub)),
    h('section', { class: 'browse', 'aria-labelledby': 'browse-h' },
      h('h2', { id: 'browse-h' }, 'Registered models'),
      h('div', { class: 'filters' }, relSel.wrap, fmtSel.wrap, qSel.wrap,
        h('div', { class: 'field' }, h('label', { for: 'f-vram', class: 'label' }, 'Fits in VRAM (GB)'), vram)),
      count, list, more));

  function draw()       {
    const shown = loaded.filter((s) => matches(s, filters));
    list.replaceChildren(...shown.map(card));
    if (!shown.length && loaded.length) list.appendChild(h('li', { class: 'empty' }, 'No loaded model matches these filters. Clear a filter or load more models.'));
    count.textContent = `${shown.length} shown of ${loaded.length} loaded · ${total} registered`;
    more.hidden = BigInt(loaded.length) >= total;
  }
  function refreshOptions()       {
    const fmts = new Set        (), qs = new Set        ();
    for (const s of loaded) for (const b of s.manifest?.manifest?.builds ?? []) { fmts.add(b.format); qs.add(b.quantization ?? 'none'); }
    fmtSel.setOptions(['', ...[...fmts].sort()]);
    qSel.setOptions(['', ...[...qs].sort()]);
  }
  async function loadPage()                {
    more.disabled = true; more.textContent = 'Loading…';
    try {
      if (!loaded.length) { count.replaceChildren(loading()); total = await hub.repoCount(); }
      const ids = await hub.repoIdsPage(loaded.length, PAGE);
      const rows = await Promise.all(ids.map((id) => hub.summary(id).catch(() => null)));
      for (const r of rows) if (r) loaded.push(r);
      refreshOptions(); draw();
      if (!ids.length) more.hidden = true;
    } catch (e) {
      list.replaceChildren(h('li', {}, status('error', `Could not read the registry: ${(e         ).message}. Check the RPC URL in Settings.`)));
      count.textContent = '';
    } finally { more.disabled = false; more.textContent = 'Load more'; }
  }
  more.addEventListener('click', loadPage);
  await loadPage();
}

function card(s             )              {
  const m = s.manifest?.manifest;
  const href = `#/repo/${s.repo.id}`;
  return h('li', { class: 'repo-card' },
    h('a', { href, class: 'repo-link' }, h('span', { class: 'slug' }, s.repo.slug || short(s.repo.id))),
    h('div', { class: 'meta' },
      h('span', { class: 'tag tag-warn' }, 'registry: ownerless'),
      h('span', { class: 'owner' }, 'owner ', addressEl(s.repo.owner)),
      h('span', { class: 'tag' }, RELATION_LABELS[s.repo.relation])),
    m ? h('p', { class: 'card-sub' }, `${m.name} · ${m.license} · ${m.builds.length} build${m.builds.length === 1 ? '' : 's'}${m.hardware.minVramGb === null ? ' · CPU ok' : ` · ${m.hardware.minVramGb} GB VRAM`}`)
      : h('p', { class: 'card-sub muted' }, s.head ? `Manifest unavailable: ${s.manifest?.error ?? 'not loaded'}` : 'No commits yet'),
    m ? h('div', { class: 'meta' }, ...[...new Set(m.builds.map((b) => `${b.format}${b.quantization ? ' ' + b.quantization : ''}`))].slice(0, 4).map((t) => h('span', { class: 'tag tag-soft' }, t))) : null);
}

function select(id        , label        , opts          , onChange                     ) {
  const sel = h('select', { id })                     ;
  const setOptions = (o          ) => {
    const cur = sel.value;
    sel.replaceChildren(...o.map((v) => h('option', { value: v }, v ? (RELATION_LABELS[v] ?? v) : 'Any')));
    if (o.includes(cur)) sel.value = cur;
  };
  setOptions(opts);
  sel.addEventListener('change', () => onChange(sel.value));
  return { wrap: h('div', { class: 'field' }, h('label', { for: id, class: 'label' }, label), sel), setOptions };
}


//# sourceURL=views/explorer.ts