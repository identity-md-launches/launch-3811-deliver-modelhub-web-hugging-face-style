import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { Hex } from 'viem';
import { useHub, useLoad, type Hub, type HubResult, type LoadState, type RepoRow } from '../../data';
import {
  AsyncState, HashText, MODEL_RELATIONS, Notice, RelationBadge, SlugWithOwner, formatRoute, navigate,
  type ExplorerQuery, type ModelRelation,
} from '../../ui';
import {
  EXPLORER_PAGE_SIZE, factsOf, hasManifestFilter, isBytes32, matches, relationOf, suggestions,
} from './model';
import './explorer.css';

export { EXPLORER_PAGE_SIZE, factsOf, hasManifestFilter, isBytes32, matches, relationOf, suggestions } from './model';
export type { ManifestFacts } from './model';

export interface ExplorerViewProps {
  readonly query: ExplorerQuery;
}

interface Listing {
  mode: 'page' | 'slug';
  total: bigint;
  offset: number;
  rows: RepoRow[];
  /** Registry IDs on this page whose reads failed; each gets its own retry. */
  failed: Hex[];
}

async function loadListing(hub: Hub, q: string | undefined, offset: number): Promise<HubResult<Listing>> {
  if (q !== undefined) {
    const found = await hub.bySlug(q);
    if (found.ok) return { ok: true, data: { mode: 'slug', total: 1n, offset: 0, rows: [found.data], failed: [] } };
    if (found.error.code === 'NOT_FOUND') return { ok: true, data: { mode: 'slug', total: 0n, offset: 0, rows: [], failed: [] } };
    return found;
  }
  const page = await hub.repos(offset, EXPLORER_PAGE_SIZE);
  return page.ok
    ? { ok: true, data: { mode: 'page', total: page.data.total, offset, rows: page.data.rows, failed: page.data.failed } }
    : page;
}

type FailedState = { status: 'failed' | 'busy' } | { status: 'loaded'; row: RepoRow };

/** A registry ID whose read failed. Retrying reads only that repository. */
function FailedRepoCard({ repoId, query }: { repoId: Hex; query: ExplorerQuery }) {
  const hub = useHub();
  const [state, setState] = useState<FailedState>({ status: 'failed' });
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);

  async function retry() {
    setState({ status: 'busy' });
    const result = await hub.repo(repoId);
    if (!mounted.current) return;
    setState(result.ok ? { status: 'loaded', row: result.data } : { status: 'failed' });
  }

  if (state.status === 'loaded') {
    return matches(state.row, query) ? <RepoCard row={state.row} /> : null;
  }
  return (
    <li className="explorer-card explorer-card-failed" data-repo-id={repoId}>
      <p><strong>Could not read this repository.</strong></p>
      <p className="explorer-head"><span className="ui-muted">repoId</span> <HashText value={repoId} label="repoId" /></p>
      <button type="button" className="ui-button" disabled={state.status === 'busy'} onClick={() => void retry()}>
        {state.status === 'busy' ? 'Retrying…' : 'Retry this repository'}
      </button>
    </li>
  );
}

/** One repository: the slug always beside its owner, relation, and manifest facts. */
export function RepoCard({ row }: { row: RepoRow }) {
  const facts = factsOf(row);
  const relation = relationOf(row);
  return (
    <li className="explorer-card" data-repo-id={row.repoId}>
      <SlugWithOwner slug={row.slug} owner={row.repo.owner} repoId={row.repoId} />
      <div className="explorer-card-meta">
        <RelationBadge relation={relation === 'unknown' ? row.repo.relation : relation} />
        {facts?.minVramGb !== undefined && (
          <span className="explorer-vram">min VRAM: {facts.minVramGb === null ? 'not stated' : `${facts.minVramGb} GB`}</span>
        )}
      </div>
      {row.manifest === null && <p className="ui-muted">No commits yet.</p>}
      {row.manifest !== null && !row.manifest.ok && (
        <p className="explorer-unverified" data-unverified="true">
          <strong>Manifest unverified:</strong> {row.manifest.message} ({row.manifest.code})
        </p>
      )}
      {row.manifest?.ok && (
        <>
          <p className="explorer-name">{row.manifest.manifest.name} <span className="ui-muted">· {row.manifest.manifest.license}</span></p>
          <dl className="explorer-facts">
            <dt>Formats</dt>
            <dd>{facts && facts.formats.length ? facts.formats.join(', ') : 'none'}</dd>
            <dt>Quantizations</dt>
            <dd>{facts && facts.quantizations.length ? facts.quantizations.join(', ') : 'none'}</dd>
          </dl>
        </>
      )}
      {row.head && (
        <p className="explorer-head">
          <span className="ui-muted">Head</span> <HashText value={row.head.commitHash} label="head commit" />
        </p>
      )}
    </li>
  );
}

function FilterForm({ query, rows }: { query: ExplorerQuery; rows: readonly RepoRow[] }) {
  const id = useId();
  const [q, setQ] = useState(query.q ?? '');
  const [relation, setRelation] = useState<string>(query.relation ?? '');
  const [format, setFormat] = useState(query.format ?? '');
  const [quant, setQuant] = useState(query.quant ?? '');
  const [vram, setVram] = useState(query.vram === undefined ? '' : String(query.vram));
  const [error, setError] = useState<string | null>(null);
  const { formats, quantizations } = suggestions(rows);

  function submit(event: FormEvent) {
    event.preventDefault();
    const next: { q?: string; relation?: ModelRelation; format?: string; quant?: string; vram?: number } = {};
    if (q.trim()) next.q = q.trim();
    if (relation) next.relation = relation as ModelRelation;
    if (format.trim()) next.format = format.trim();
    if (quant.trim()) next.quant = quant.trim();
    if (vram.trim()) {
      if (!/^\d+(?:\.\d+)?$/.test(vram.trim())) {
        setError('Max VRAM must be a nonnegative decimal number of GB.');
        return;
      }
      next.vram = Number(vram.trim());
    }
    try {
      navigate({ kind: 'explorer', query: next });
      setError(null);
    } catch {
      setError('Those filters cannot be expressed in the address bar.');
    }
  }

  return (
    <form className="explorer-filters" role="search" aria-label="Search and filter repositories" onSubmit={submit}>
      <label>Slug
        <input name="q" value={q} onChange={e => setQ(e.target.value)} placeholder="exact slug, e.g. org/model" />
      </label>
      <label>Relation
        <select name="relation" value={relation} onChange={e => setRelation(e.target.value)}>
          <option value="">any</option>
          {MODEL_RELATIONS.map(r => <option key={r} value={r}>{r}</option>)}
        </select>
      </label>
      <label>Format
        <input name="format" value={format} onChange={e => setFormat(e.target.value)} list={`${id}-formats`} placeholder="any" />
      </label>
      <datalist id={`${id}-formats`}>{formats.map(v => <option key={v} value={v} />)}</datalist>
      <label>Quantization
        <input name="quant" value={quant} onChange={e => setQuant(e.target.value)} list={`${id}-quants`} placeholder="any" />
      </label>
      <datalist id={`${id}-quants`}>{quantizations.map(v => <option key={v} value={v} />)}</datalist>
      <label>Max VRAM (GB)
        <input name="vram" inputMode="decimal" value={vram} onChange={e => setVram(e.target.value)} placeholder="any" />
      </label>
      <div className="explorer-actions">
        <button type="submit" className="ui-button">Apply</button>
        <a className="ui-button" href={formatRoute({ kind: 'explorer', query: {} })}>Clear</a>
      </div>
      {error && <p role="alert" className="explorer-error">{error}</p>}
    </form>
  );
}

type LookupState = { status: 'idle' } | { status: 'busy' } | { status: 'error'; message: string };

/** Resolve a bytes32 as a repoId first, then as a commitHash, and navigate to it. */
function Lookup() {
  const hub = useHub();
  const [value, setValue] = useState('');
  const [state, setState] = useState<LookupState>({ status: 'idle' });
  // Each submit gets a number; unmounting or a newer submit invalidates older lookups,
  // so a late response never navigates away from the page the visitor chose.
  const current = useRef(0);
  useEffect(() => () => { current.current += 1; }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const id = value.trim();
    if (!isBytes32(id)) {
      setState({ status: 'error', message: 'Enter a repoId or commitHash: 0x followed by 64 hexadecimal characters.' });
      return;
    }
    const ticket = ++current.current;
    const stale = () => ticket !== current.current;
    setState({ status: 'busy' });
    try {
      const repo = await hub.repo(id);
      if (stale()) return;
      if (repo.ok) {
        navigate({ kind: 'model', repoId: repo.data.repoId, tab: 'card' });
        setState({ status: 'idle' });
        return;
      }
      const commit = await hub.byCommit(id);
      if (stale()) return;
      if (commit.ok) {
        navigate({ kind: 'commit', commitHash: commit.data.commit.commitHash });
        setState({ status: 'idle' });
        return;
      }
      const missing = repo.error.code === 'NOT_FOUND' && commit.error.code === 'NOT_FOUND';
      setState({ status: 'error', message: missing ? 'No repository or commit has that identifier.' : commit.error.message });
    } catch {
      if (stale()) return;
      setState({ status: 'error', message: 'Lookup failed. Try again.' });
    }
  }

  return (
    <form className="explorer-lookup" aria-label="Direct lookup" onSubmit={e => void submit(e)}>
      <label>repoId or commitHash
        <input name="lookup" value={value} onChange={e => setValue(e.target.value)} placeholder="0x…" spellCheck={false} />
      </label>
      <button type="submit" className="ui-button" disabled={state.status === 'busy'}>
        {state.status === 'busy' ? 'Looking up…' : 'Open'}
      </button>
      {state.status === 'error' && <p role="alert" className="explorer-error">{state.message}</p>}
    </form>
  );
}

function Explorer({ query }: ExplorerViewProps) {
  const [offset, setOffset] = useState(0);
  const load = useLoad(hub => loadListing(hub, query.q, offset), [query.q, offset]);
  const rows = load.data?.rows ?? [];
  return (
    <>
      <FilterForm query={query} rows={rows} />
      <Lookup />
      <Notice tone="info">
        Slugs are first-come and prove nothing: check the owner address beside each one. Records are read from the
        ownerless registry and manifests are verified against their content identifier.
      </Notice>
      <Results query={query} offset={offset} setOffset={setOffset} load={load} />
    </>
  );
}

function Results({ query, offset, setOffset, load }: ExplorerViewProps & {
  offset: number; setOffset: (offset: number) => void; load: LoadState<Listing>;
}) {
  const rows = load.data?.rows ?? [];
  const shown = rows.filter(row => matches(row, query));
  const unverifiedHidden = hasManifestFilter(query)
    ? rows.filter(row => row.manifest !== null && !row.manifest.ok && (query.relation === undefined || relationOf(row) === query.relation)).length
    : 0;

  let body;
  if (load.status === 'loading') {
    body = <AsyncState status="loading" message="Loading repositories…" />;
  } else if (load.status === 'error') {
    body = <AsyncState status="error" error={load.error.message} onRetry={load.reload} />;
  } else if (load.data.rows.length === 0 && load.data.failed.length === 0) {
    body = <AsyncState status="empty" message={load.data.mode === 'slug'
      ? `No repository is registered under the slug "${query.q}".`
      : 'No repositories are registered yet.'} />;
  } else {
    const unread = load.data.failed;
    const list = shown.length || unread.length
      ? (
        <ul className="explorer-grid">
          {shown.map(row => <RepoCard key={row.repoId} row={row} />)}
          {unread.map(id => <FailedRepoCard key={id} repoId={id} query={query} />)}
        </ul>
      )
      : <p role="status">No repositories {load.data.mode === 'page' ? 'on this page ' : ''}match these filters.</p>;
    const failed = rows.filter(row => row.manifest !== null && !row.manifest.ok).length;
    const content = (
      <>
        {unread.length > 0 && (
          <Notice tone="warning" title="Some repositories could not be read">
            {unread.length} of {rows.length + unread.length} on this page could not be read. The others are shown; retry each one below.
          </Notice>
        )}
        {failed > 0 && (
          <Notice tone="warning" title="Unverified manifests">
            {failed} of {rows.length} listed {failed === 1 ? 'repository has a manifest' : 'repositories have manifests'} that failed verification. They stay listed and are marked.
            {unverifiedHidden > 0 && ` ${unverifiedHidden} cannot match the format, quantization or VRAM filters.`}
          </Notice>
        )}
        {list}
      </>
    );
    const total = Number(load.data.total);
    const end = load.data.offset + rows.length + unread.length;
    body = load.data.mode === 'page' && (load.data.offset > 0 || BigInt(end) < load.data.total)
      ? <AsyncState status="partial" loaded={rows.length + unread.length} total={total}
          message={`Showing registry entries ${load.data.offset + 1}–${end}. Filters apply to this page.`}>{content}</AsyncState>
      : <AsyncState status="ready">{content}</AsyncState>;
  }

  const hasPrev = load.data?.mode === 'page' && offset > 0;
  const hasNext = load.data?.mode === 'page' && BigInt(offset + EXPLORER_PAGE_SIZE) < load.data.total;
  return (
    <section className="explorer-results" aria-label="Repositories">
      {body}
      {(hasPrev || hasNext) && (
        <nav className="explorer-pager" aria-label="Pages">
          <button type="button" className="ui-button" disabled={!hasPrev}
            onClick={() => setOffset(Math.max(0, offset - EXPLORER_PAGE_SIZE))}>Previous page</button>
          <button type="button" className="ui-button" disabled={!hasNext}
            onClick={() => setOffset(offset + EXPLORER_PAGE_SIZE)}>Next page</button>
        </nav>
      )}
    </section>
  );
}

/**
 * Explorer route (#/?q=&relation=&format=&quant=&vram=). Pages hub.repos, or
 * resolves an exact slug through hub.bySlug, and filters the loaded rows.
 */
export default function ExplorerView({ query }: ExplorerViewProps) {
  // Remount on route change so form fields and paging follow the hash.
  const key = formatRoute({ kind: 'explorer', query });
  return (
    <div className="explorer">
      <h1 id="page-title" className="explorer-title">Search models</h1>
      <Explorer key={key} query={query} />
    </div>
  );
}

export { ExplorerView };
