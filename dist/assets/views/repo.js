import { h, mount, status, loading, addressEl, mono, copyButton, fmtTime, short } from '../ui/dom.js';
import { renderMarkdown } from '../ui/markdown.js';
                                                                          
import { ZERO32, ZERO_ADDR, CommitMismatchError, RELATION_LABELS } from '../lib/hub.js';
                                                                         
import { isKnownSource, magnetFor, normalizeSha, STREAM_HASH_LIMIT } from '../lib/manifest.js';
import { Sha256 } from '../lib/sha256.js';
import { bytesToHex, formatBytes } from '../lib/bytes.js';
import { trimSlash } from '../lib/settings.js';
import { slugLine } from './explorer.js';

                                           
const TABS                  = [['card', 'Model card'], ['files', 'Files'], ['reputation', 'Reputation']];

export async function renderRepo(root             , hub     , repoId        , tab     , query                 )                {
  mount(root, loading());
  let s             ;
  try {
    if (!/^0x[0-9a-fA-F]{64}$/.test(repoId) || !(await hub.repoExists(repoId))) {
      mount(root, status('error', `No repo ${repoId} in registry ${hub.settings.registry}.`), h('p', {}, h('a', { href: '#/' }, 'Back to models')));
      return;
    }
    s = await hub.summary(repoId);
  } catch (e) { mount(root, status('error', `Could not load repo: ${(e         ).message}`)); return; }
  const commitQ = query.get('commit') ?? '';
  const q = commitQ ? `?commit=${commitQ}` : '';
  const body = h('div', { class: 'tab-body', id: 'panel' });
  mount(root,
    h('nav', { class: 'crumbs', 'aria-label': 'Breadcrumb' }, h('a', { href: '#/' }, 'Models'), ' / ', h('span', {}, s.repo.slug || short(repoId))),
    h('header', { class: 'repo-head' },
      h('h1', { class: 'repo-title' }, s.manifest?.manifest?.name ?? (s.repo.slug || short(repoId))),
      slugLine(s.repo.slug, s.repo.owner),
      h('p', { class: 'help' }, 'First-come slugs prove nothing. Judge a model by its owner address and verified content.')),
    h('nav', { class: 'tabs', 'aria-label': 'Repo sections' },
      ...TABS.map(([t, label]) => h('a', {
        class: 'tab', href: `#/repo/${repoId}${t === 'card' ? '' : '/' + t}${q}`, 'aria-current': t === tab ? 'page' : null,
      }, label))),
    body);
  if (tab === 'files') await renderFiles(body, hub, s, commitQ);
  else if (tab === 'reputation') await renderReputation(body, hub, s, commitQ);
  else await renderCard(body, hub, s);
}

async function manifestFor(hub     , s             , commit        )                                                                                {
  if (!commit) return { commit: s.head, manifest: s.manifest?.manifest ?? null, error: s.manifest?.error };
  const owner = await hub.repoOfCommit(commit).catch(() => ZERO32);
  if (owner.toLowerCase() !== s.repo.id.toLowerCase()) return { commit: null, manifest: null, error: new CommitMismatchError(commit, s.repo.id, owner).message };
  const c = await hub.getCommit(commit);
  const st = await hub.manifestState(c.manifestCID);
  return { commit: c, manifest: st.manifest ?? null, error: st.error };
}

function dl(rows                           )              {
  return h('dl', { class: 'kv' }, ...rows.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));
}
const addrOrNone = (a        )              => (a.toLowerCase() === ZERO_ADDR ? h('span', { class: 'muted' }, 'none') : h('span', { class: 'addr-row' }, addressEl(a), copyButton(a)));

async function renderCard(root             , hub     , s             )                {
  const r = s.repo;
  const m = s.manifest?.manifest;
  const readme = h('section', { class: 'panel', 'aria-labelledby': 'readme-h' }, h('h2', { id: 'readme-h' }, 'README'), loading('Fetching and verifying README…'));
  const history = h('section', { class: 'panel', 'aria-labelledby': 'hist-h' }, h('h2', { id: 'hist-h' }, 'Commit history'), loading());
  const lineage = h('section', { class: 'panel', 'aria-labelledby': 'lin-h' }, h('h2', { id: 'lin-h' }, 'Lineage'), loading());
  mount(root,
    h('div', { class: 'grid-2' },
      h('div', { class: 'stack' }, readme, history),
      h('div', { class: 'stack' },
        h('section', { class: 'panel', 'aria-labelledby': 'roles-h' }, h('h2', { id: 'roles-h' }, 'Roles'),
          dl([['Owner', addrOrNone(r.owner)], ['Maintainer', addrOrNone(r.maintainer)], ['Pending owner', addrOrNone(r.pendingOwner)],
            ['Role epoch', String(r.roleEpoch)], ['Relation', RELATION_LABELS[r.relation]], ['Created', fmtTime(r.createdAt)], ['Commits', String(r.commitCount)],
            ['repoId', h('span', { class: 'addr-row' }, mono(r.id), copyButton(r.id))]])),
        m ? h('section', { class: 'panel', 'aria-labelledby': 'hw-h' }, h('h2', { id: 'hw-h' }, 'Hardware and license'),
          dl([['License', m.license], ['Min RAM', `${m.hardware.minRamGb} GB`], ['Min VRAM', m.hardware.minVramGb === null ? 'none (CPU ok)' : `${m.hardware.minVramGb} GB`],
            ['Accelerators', m.hardware.accelerators.join(', ') || 'any'], ['Notes', m.hardware.notes || 'none']]),
          m.links.length ? h('ul', { class: 'links' }, ...m.links.map((l) => h('li', {}, `${l.rel}: `,
            /^https:\/\//.test(l.href) ? h('a', { href: l.href, rel: 'noopener noreferrer nofollow', target: '_blank' }, l.href) : h('code', {}, l.href)))) : null) : null,
        lineage)));

  if (!m) mount(readme, h('h2', { id: 'readme-h' }, 'README'), status('warn', s.head ? `No verified manifest: ${s.manifest?.error ?? 'unknown error'}` : 'This repo has no commits yet.'));
  else hub.loadReadme(m)
    .then((md) => mount(readme, h('h2', { id: 'readme-h' }, 'README ', h('span', { class: 'tag tag-ok' }, 'sha256 verified')), renderMarkdown(md)))
    .catch((e) => mount(readme, h('h2', { id: 'readme-h' }, 'README'), status('error', `README not shown: ${(e         ).message}`)));

  // History: commitHashesPage + getCommit, with each commit's parentHash.
  hub.commitHashesPage(r.id, 0, 25).then(async (hashes) => {
    const commits = await Promise.all(hashes.map((x) => hub.getCommit(x)));
    const known = new Set(commits.map((c) => c.commitHash.toLowerCase()));
    mount(history, h('h2', { id: 'hist-h' }, 'Commit history'),
      commits.length ? h('ol', { class: 'history' },
        ...[...commits].reverse().map((c) => h('li', {},
          h('div', { class: 'addr-row' }, h('strong', {}, `#${c.index}`), mono(c.commitHash), copyButton(c.commitHash),
            c.commitHash.toLowerCase() === r.headCommitHash.toLowerCase() ? h('span', { class: 'tag tag-ok' }, 'head') : null),
          h('p', { class: 'help' }, `${fmtTime(c.timestamp)} · author `, addressEl(c.author), ' · parent ',
            c.parentHash === ZERO32 ? 'none (first commit)' : mono(c.parentHash),
            c.parentHash !== ZERO32 && !known.has(c.parentHash.toLowerCase()) ? ' (outside this page)' : ''),
          h('p', { class: 'help' }, h('a', { href: `#/repo/${r.id}/files?commit=${c.commitHash}` }, 'Files'), ' · ',
            h('a', { href: `#/repo/${r.id}/reputation?commit=${c.commitHash}` }, 'Claims'))))) : h('p', { class: 'muted' }, 'No commits.'),
      Number(r.commitCount) > 25 ? h('p', { class: 'help' }, `Showing the first 25 of ${r.commitCount} commits.`) : null);
  }).catch((e) => mount(history, h('h2', { id: 'hist-h' }, 'Commit history'), status('error', (e         ).message)));

  // Lineage: baseRepoId upward, derivativesPage downward, mergeParents as unverified claims.
  (async () => {
    const base = r.baseRepoId !== ZERO32 ? await hub.getRepo(r.baseRepoId).catch(() => null) : null;
    const derivIds = await hub.derivativesPage(r.id, 0, 50);
    const derivs = await Promise.all(derivIds.map((id) => hub.getRepo(id).catch(() => null)));
    mount(lineage, h('h2', { id: 'lin-h' }, 'Lineage'),
      h('p', { class: 'help' }, 'A parent never endorses a derivative. Anyone can register a repo that names this one as its base.'),
      h('h3', {}, 'Base model'),
      r.baseRepoId === ZERO32 ? h('p', { class: 'muted' }, 'None declared.')
        : h('p', {}, h('a', { href: `#/repo/${r.baseRepoId}` }, base?.slug || short(r.baseRepoId)), ' ', base ? h('span', { class: 'help' }, 'owner ', addressEl(base.owner)) : ''),
      h('h3', {}, `Derivatives (${derivIds.length})`),
      derivs.length ? h('ul', { class: 'tree' }, ...derivs.map((d, i) => h('li', {},
        h('a', { href: `#/repo/${derivIds[i]}` }, d?.slug || short(derivIds[i])),
        d ? h('span', { class: 'help' }, ` ${RELATION_LABELS[d.relation]} · owner `, addressEl(d.owner), ' · not endorsed by this repo') : ''))) : h('p', { class: 'muted' }, 'None registered.'),
      m && m.mergeParents.length ? [h('h3', {}, 'Merge parents'),
        h('p', { class: 'help' }, 'Listed by the manifest author. The registry does not check them.'),
        h('ul', { class: 'tree' }, ...m.mergeParents.map((p) => h('li', {}, mono(p), ' ', h('span', { class: 'tag tag-warn' }, 'unverified claim'))))] : null);
  })().catch((e) => mount(lineage, h('h2', { id: 'lin-h' }, 'Lineage'), status('error', (e         ).message)));
}

export function sourceLink(ipfsGateway        , arweaveGateway        , src        )                                                         {
  const known = isKnownSource(src.type);
  const ipfs = trimSlash(ipfsGateway), ar = trimSlash(arweaveGateway);
  let href                = null;
  if (src.type === 'https' && /^https:\/\//.test(src.ref)) href = src.ref;
  if (src.type === 'ipfs') href = `${ipfs}/ipfs/${src.ref.replace(/^ipfs:\/\//, '')}`;
  if (src.type === 'arweave') href = `${ar}/${src.ref.replace(/^ar:\/\//, '')}`;
  if ((src.type === 'bittorrent-v1' || src.type === 'bittorrent-v2') && src.ref.startsWith('magnet:')) href = src.ref;
  return { label: known ? src.type : `${src.type} (unverified mirror)`, href: known ? href : null, known };
}

async function renderFiles(root             , hub     , s             , commit        )                {
  mount(root, loading());
  const { commit: c, manifest: m, error } = await manifestFor(hub, s, commit);
  if (!m || !c) { mount(root, status('error', error ?? 'No manifest for this repo.')); return; }
  const verify = `modelhub-cli manifest verify ${c.manifestCID}`;
  const panel = h('div', { class: 'build-panel', role: 'tabpanel', tabindex: '-1' });
  const tabs = h('div', { class: 'tabs tabs-sub', role: 'tablist', 'aria-label': 'Builds' });
  const show = (i        )       => {
    [...tabs.children].forEach((t, j) => { t.setAttribute('aria-selected', String(i === j)); (t               ).tabIndex = i === j ? 0 : -1; });
    panel.setAttribute('aria-labelledby', `build-${i}`);
    mount(panel, buildView(hub, m.builds[i]));
  };
  m.builds.forEach((b, i) => {
    const t = h('button', { type: 'button', role: 'tab', id: `build-${i}`, class: 'tab' }, `${b.id} · ${b.format}${b.quantization ? ' ' + b.quantization : ''}`);
    t.addEventListener('click', () => show(i));
    t.addEventListener('keydown', (ev) => {
      const k = (ev                 ).key;
      if (k === 'ArrowRight' || k === 'ArrowLeft') {
        const n = (i + (k === 'ArrowRight' ? 1 : -1) + m.builds.length) % m.builds.length;
        show(n); (tabs.children[n]               ).focus();
      }
    });
    tabs.appendChild(t);
  });
  mount(root,
    h('section', { class: 'panel' },
      h('h2', {}, 'Verify locally'),
      h('p', { class: 'help' }, 'Commit ', mono(c.commitHash), ' · manifest ', mono(c.manifestCID), ' (content checked against its CID in this browser)'),
      h('div', { class: 'cmd' }, h('code', {}, verify), copyButton(verify))),
    m.builds.length ? [tabs, panel] : status('info', 'This manifest lists no builds.'));
  if (m.builds.length) show(0);
}

function buildView(hub     , b       )              {
  const magnet = magnetFor(b);
  return h('div', { class: 'stack' },
    dl([['Format', b.format], ['Quantization', b.quantization ?? 'none'],
      ['Total size', `${formatBytes(b.sizeBytes)} (${b.sizeBytes.toLocaleString('en-US')} bytes)`],
      ['Build sha256', h('span', { class: 'addr-row' }, mono(b.sha256), copyButton(normalizeSha(b.sha256), 'Copy SHA256'))],
      ['BitTorrent', magnet ? h('span', { class: 'addr-row' }, h('a', { href: magnet }, 'Open magnet'), copyButton(magnet, 'Copy magnet')) : 'none']]),
    h('ul', { class: 'shards' }, ...[...b.shards].sort((x, y) => x.index - y.index).map((sh) => shardView(hub, sh))));
}

function shardView(hub     , sh       )              {
  const out = h('p', { class: 'help', 'aria-live': 'polite' });
  const links = sh.sources.map((src) => sourceLink(hub.settings.ipfsGateway, hub.settings.arweaveGateway, src));
  const streamable = links.find((l) => l.known && l.href && /^https?:/.test(l.href));
  let action             ;
  if (sh.sizeBytes >= STREAM_HASH_LIMIT) action = h('p', { class: 'help' }, 'In-browser hashing is limited to files under 2 GB. Use modelhub-cli for this shard.');
  else if (!streamable) action = h('p', { class: 'help' }, 'No HTTPS, IPFS or Arweave source to hash from in the browser.');
  else {
    const btn = h('button', { type: 'button', class: 'btn btn-sm' }, `Hash in browser (${formatBytes(sh.sizeBytes)})`)                     ;
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const res = await fetch(streamable.href          );
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
        const reader = res.body.getReader();
        const hasher = new Sha256();
        let n = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          n += value.length;
          if (n > sh.sizeBytes) { await reader.cancel(); throw new Error('more bytes than the manifest declares'); }
          hasher.update(value);
          out.textContent = `Hashing… ${Math.floor((n / Math.max(1, sh.sizeBytes)) * 100)}%`;
        }
        const got = bytesToHex(hasher.digest()).slice(2);
        const ok = got === normalizeSha(sh.sha256) && n === sh.sizeBytes;
        out.textContent = ok ? `Match: sha256 ${got}` : `Mismatch: got ${got} (${n} bytes), expected ${normalizeSha(sh.sha256)}. Do not use this file.`;
        out.className = ok ? 'help ok' : 'help bad';
      } catch (e) { out.textContent = `Hash failed: ${(e         ).message}`; }
      finally { btn.disabled = false; }
    });
    action = btn;
  }
  return h('li', { class: 'shard' },
    h('div', { class: 'shard-head' }, h('strong', { class: 'path' }, sh.path), h('span', { class: 'muted' }, formatBytes(sh.sizeBytes))),
    h('div', { class: 'addr-row' }, h('span', { class: 'help' }, 'sha256'), mono(sh.sha256), copyButton(normalizeSha(sh.sha256), 'Copy SHA256')),
    h('ul', { class: 'sources' }, ...sh.sources.map((src, i) => {
      const l = links[i];
      return h('li', {}, h('span', { class: l.known ? 'tag tag-soft' : 'tag tag-warn' }, l.label), ' ',
        l.href ? h('a', { href: l.href, rel: 'noopener noreferrer nofollow', target: '_blank' }, short(src.ref, 14)) : h('code', { class: 'hash', title: src.ref }, short(src.ref, 14)),
        ' ', copyButton(src.ref));
    })),
    action, out);
}

export function formatFixed(v        , d        )         {
  const neg = v < 0n;
  const a = neg ? -v : v;
  const p = 10n ** BigInt(d);
  const frac = d ? '.' + (a % p).toString().padStart(d, '0') : '';
  return `${neg ? '-' : ''}${a / p}${frac}`;
}

async function renderReputation(root             , hub     , s             , commitQ        )                {
  const commit = commitQ || s.repo.headCommitHash;
  const warn = status('warn', h('strong', {}, 'Claims, not audits. '), 'Anyone can deploy an identity or reputation registry and attest to anything. Records are grouped by the registry address that issued them; judge each registry yourself.');
  if (!commit || commit === ZERO32) { mount(root, warn, status('info', 'This repo has no commits, so there is nothing to attest.')); return; }
  mount(root, warn, loading('Checking the commit belongs to this repo…'));
  let groups              ;
  try { groups = await hub.claims(s.repo.id, commit); }
  catch (e) { mount(root, warn, status('error', (e         ).message)); return; }
  mount(root, warn,
    h('p', { class: 'help' }, 'Commit ', mono(commit), commit.toLowerCase() === s.repo.headCommitHash.toLowerCase() ? ' (head)' : ''),
    groups.length ? groups.map((g) => h('section', { class: 'panel' },
      h('h2', { class: 'addr-row' }, 'Registry ', addressEl(g.registry), copyButton(g.registry)),
      g.attestations.length ? [h('h3', {}, `Attestations (${g.attestations.length})`), h('ul', { class: 'claims' }, ...g.attestations.map((a) => h('li', {},
        h('div', { class: 'addr-row' }, `#${a.id} · agent ${a.agentId} · attester `, addressEl(a.attester)),
        h('p', { class: 'help' }, 'schema ', mono(a.schema), ' · claim ', mono(a.claimHash), ` · ${fmtTime(a.timestamp)}`),
        a.claimURI ? h('p', { class: 'help' }, 'claimURI ', h('code', { class: 'hash', title: a.claimURI }, short(a.claimURI, 20))) : null)))] : null,
      g.benchmarks.length ? [h('h3', {}, `Benchmarks (${g.benchmarks.length})`), h('ul', { class: 'claims' }, ...g.benchmarks.map((b) => h('li', {},
        h('div', { class: 'addr-row' }, h('strong', {}, b.benchmarkTag || 'untagged'), ` ${formatFixed(b.value, b.valueDecimals)}`),
        h('p', { class: 'help' }, `#${b.id} · agent ${b.agentId} on subject ${b.subjectAgentId} · attester `, addressEl(b.attester),
          ' · reputation registry ', addressEl(b.reputationRegistry), ` · ${fmtTime(b.timestamp)}`))))] : null))
      : status('info', 'No attestations or benchmarks for this commit.'));
}


//# sourceURL=views/repo.ts