import { useEffect, useState, type ReactNode } from 'react';
import type { Hex } from 'viem';
import { zeroAddress, zeroHash } from 'viem';
import {
  useHub, useLoad, type Commit, type CommitRow, type ContentResult, type ContentSuccess,
  type HistoryPage, type Lineage, type RepoRow, type RepoRef,
} from '../../data';
import type { Manifest } from '../../manifest';
import {
  Address, AsyncState, HashText, Markdown, Notice, RegistryLabel, RelationBadge, SlugWithOwner,
  formatRoute, type Bytes32,
} from '../../ui';
import './card.css';

/** Props for the model card. `commit` selects a revision; omitted selects head. */
export interface ModelCardProps {
  readonly repoId: string;
  readonly commit?: string;
}

/** Props for the standalone commit route, which resolves a commit to its repository. */
export interface CommitViewProps {
  readonly commitHash: string;
}

const BYTES32 = /^0x[0-9a-fA-F]{64}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

function isBytes32(value: string): value is Bytes32 {
  return BYTES32.test(value);
}

function asAddress(value: string): `0x${string}` {
  return value as `0x${string}`;
}

function formatTimestamp(timestamp: bigint | number): string {
  const n = typeof timestamp === 'bigint' ? Number(timestamp) : timestamp;
  if (!Number.isFinite(n) || n <= 0 || n > 8_640_000_000_000) return String(timestamp);
  return new Date(n * 1000).toISOString();
}

function isZeroAddress(value: string): boolean {
  return value.toLowerCase() === zeroAddress;
}

function isGenesis(parent: string): boolean {
  return parent.toLowerCase() === zeroHash;
}

interface IdentityProps {
  readonly slug: string;
  readonly owner: string;
  readonly repoId: Bytes32;
}

/** A slug always appears with its actual owner and the permanent first-come hint. */
function RepoIdentity({ slug, owner, repoId }: IdentityProps) {
  if (!ADDRESS.test(owner)) {
    return (
      <div className="model-card-identity">
        <code className="ui-identifier">{slug || '(unnamed repository)'}</code>
        <RegistryLabel />
        <span className="ui-muted">owner unavailable</span>
        <span className="ui-slug-hint">slugs are first-come and prove nothing</span>
      </div>
    );
  }
  return <SlugWithOwner slug={slug} owner={asAddress(owner)} repoId={repoId} />;
}

/** Frame with the statements that are always visible on a model card. */
function CardFrame({ children }: { readonly children: ReactNode }) {
  return (
    <section className="model-card-view" aria-label="Model card">
      <header className="model-card-header">
        <RegistryLabel />
        <span className="ui-muted">Read-only · Ethereum Sepolia</span>
      </header>
      <Notice tone="warning" title="Lineage claims">
        <p>Lineage rule: a parent never endorses a derivative. mergeParents are unverified claims; derivatives are registry entries, not endorsements.</p>
      </Notice>
      {children}
    </section>
  );
}

function InvalidInput({ message, reload }: { readonly message: string; readonly reload: () => void }) {
  return (
    <CardFrame>
      <AsyncState status="error" error={message} onRetry={reload} retryLabel="Retry" />
    </CardFrame>
  );
}

function Field({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="model-card-field">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function OwnerField({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <Field label={label}>
      {ADDRESS.test(value) ? (
        <>
          <Address value={asAddress(value)} label={label.toLowerCase()} />
          {isZeroAddress(value) && <span className="ui-muted"> (none set)</span>}
        </>
      ) : (
        <code className="ui-identifier">{value}</code>
      )}
    </Field>
  );
}

function RepoSummary({ row }: { readonly row: RepoRow }) {
  const { repo } = row;
  return (
    <section className="model-card-section" aria-label="Repository details">
      <h1 className="model-card-title">
        <RepoIdentity slug={row.slug} owner={repo.owner} repoId={asAddress(row.repoId) as Bytes32} />
      </h1>
      <p className="model-card-meta">
        <RelationBadge relation={repo.relation} />
        <span className="ui-muted">repo ID</span>
        <code className="ui-identifier">{row.repoId}</code>
      </p>
      <dl className="model-card-fields">
        <OwnerField label="Owner" value={repo.owner} />
        <OwnerField label="Maintainer" value={repo.maintainer} />
        <OwnerField label="Pending owner" value={repo.pendingOwner} />
        <Field label="roleEpoch">
          <code className="ui-identifier">{String(repo.roleEpoch)}</code>
        </Field>
        <Field label="Relation">
          <RelationBadge relation={repo.relation} />
        </Field>
        <Field label="Base repository">
          {isGenesis(repo.baseRepoId) ? (
            <span className="ui-muted">none (genesis)</span>
          ) : (
            <code className="ui-identifier">{repo.baseRepoId}</code>
          )}
        </Field>
        <Field label="Created">
          <span>{formatTimestamp(repo.createdAt)}</span>
        </Field>
        <Field label="Commits">
          <span>{String(repo.commitCount)}</span>
        </Field>
      </dl>
    </section>
  );
}

function ManifestSummary({ content }: { readonly content: ContentSuccess }) {
  const { manifest } = content;
  return (
    <section className="model-card-section" aria-label="Manifest details">
      <h2>Manifest</h2>
      <p className="model-card-meta">
        <span className="ui-muted">Verified {content.identifier.kind} manifest</span>
        <code className="ui-identifier">{content.identifier.id}</code>
      </p>
      <dl className="model-card-fields">
        <Field label="Name"><span>{manifest.name}</span></Field>
        <Field label="License"><span>{manifest.license}</span></Field>
        <Field label="Schema"><code className="ui-identifier">{manifest.schema}</code></Field>
        <Field label="Minimum RAM"><span>{manifest.hardware.minRamGb === null ? 'not specified' : `${manifest.hardware.minRamGb} GB`}</span></Field>
        <Field label="Minimum VRAM">
          <span>{manifest.hardware.minVramGb === null ? 'not specified' : `${manifest.hardware.minVramGb} GB`}</span>
        </Field>
        <Field label="Accelerators">
          <span>{manifest.hardware.accelerators.length > 0 ? manifest.hardware.accelerators.join(', ') : 'none listed'}</span>
        </Field>
        {manifest.hardware.notes && <Field label="Hardware notes"><span>{manifest.hardware.notes}</span></Field>}
      </dl>
      <div className="model-card-merge-parents">
        <h3>mergeParents <span className="ui-muted">(unverified claims)</span></h3>
        {manifest.mergeParents && manifest.mergeParents.length > 0 ? (
          <ul>
            {manifest.mergeParents.map((hash, index) => (
              <li key={`${hash}-${index}`}>
                {isBytes32(hash)
                  ? <HashText value={hash} label="merge parent" />
                  : <code className="ui-identifier">{hash}</code>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="ui-muted">No mergeParents are claimed.</p>
        )}
      </div>
    </section>
  );
}

function ReadmeSection({ content }: { readonly content: ContentSuccess }) {
  const { readme } = content;
  return (
    <section className="model-card-section" aria-label="README">
      <h2>README</h2>
      {readme.status === 'verified' ? (
        <>
          <p className="ui-muted">
            {readme.source === 'standalone'
              ? 'Retrieved by content ID and verified against the manifest\'s README SHA-256.'
              : 'Verified against the manifest\'s README SHA-256.'}
          </p>
          <Markdown className="model-card-readme">{readme.text}</Markdown>
        </>
      ) : readme.status === 'absent' ? (
        <p className="ui-muted">This manifest references no README.</p>
      ) : (
        <Notice tone="info" title="README unavailable">
          <p>{readme.reason ?? 'The manifest references a README, but verified content was not available in this bundle.'}</p>
        </Notice>
      )}
    </section>
  );
}

function ManifestSection({ manifest, onRetry }: {
  readonly manifest: ContentResult | null;
  readonly onRetry: () => void;
}) {
  if (manifest === null) {
    return (
      <AsyncState status="empty" message="No manifest is recorded for this commit." />
    );
  }
  if (!manifest.ok) {
    return (
      <AsyncState
        status="partial"
        loaded={1}
        total={2}
        message={`Verified manifest unavailable: ${manifest.message}`}
        onRetry={onRetry}
      >
        <section className="model-card-section" aria-label="Manifest details">
          <h2>Manifest</h2>
          <p className="ui-muted">Repository metadata is shown, but README, hardware and merge parent claims could not be verified.</p>
        </section>
      </AsyncState>
    );
  }
  return (
    <>
      <ReadmeSection content={manifest} />
      <ManifestSummary content={manifest} />
    </>
  );
}

function CommitDetails({ commit }: { readonly commit: Commit }) {
  return (
    <dl className="model-card-fields">
      <Field label="Commit"><HashText value={commit.commitHash} label="commit hash" /></Field>
      <Field label="Parent">
        {isGenesis(commit.parentHash)
          ? <span className="ui-muted">genesis (no parent)</span>
          : <HashText value={commit.parentHash} label="parent hash" />}
      </Field>
      <Field label="Index"><span>{String(commit.index)}</span></Field>
      <Field label="Timestamp"><span>{formatTimestamp(commit.timestamp)}</span></Field>
      <Field label="Author">
        {ADDRESS.test(commit.author)
          ? <Address value={asAddress(commit.author)} label="commit author" />
          : <code className="ui-identifier">{commit.author}</code>}
      </Field>
      <Field label="Manifest CID"><code className="ui-identifier">{commit.manifestCID}</code></Field>
      {commit.changelogURI && <Field label="Changelog URI"><code className="ui-identifier">{commit.changelogURI}</code></Field>}
    </dl>
  );
}

function HistorySection({ state, repoId, selected }: {
  readonly state: ReturnType<typeof useLoad<HistoryPage>>;
  readonly repoId: Bytes32;
  readonly selected: string | undefined;
}) {
  const hub = useHub();
  // Older pages read through commitHashesPage, appended below the first page.
  const [older, setOlder] = useState<{ first: HistoryPage; commits: Commit[]; next: number | null }>();
  const [more, setMore] = useState<'idle' | 'busy' | 'error'>('idle');
  useEffect(() => { setOlder(undefined); setMore('idle'); }, [state.data]);

  if (state.status === 'loading') return <AsyncState status="loading" message="Loading commit history…" />;
  if (state.status === 'error') {
    return <AsyncState status="error" error={state.error.message} onRetry={state.reload} />;
  }
  const first = state.data;
  const extra = older?.first === first ? older : undefined;
  const commits = extra ? [...first.commits, ...extra.commits] : first.commits;
  const next = extra ? extra.next : first.next;
  if (commits.length === 0) {
    return <AsyncState status="empty" message="No commits recorded for this repository." />;
  }

  async function loadOlder() {
    if (next === null) return;
    setMore('busy');
    const result = await hub.history(repoId as Hex, next);
    if (!result.ok) return setMore('error');
    setOlder({ first, commits: [...(extra?.commits ?? []), ...result.data.commits], next: result.data.next });
    setMore('idle');
  }

  return (
    <>
    <p className="ui-muted">
      Showing {commits.length} of {String(first.total)} {first.total === 1n ? 'commit' : 'commits'}, newest first.
    </p>
    <ol className="model-card-history">
      {commits.map((commit) => {
        const isSelected = selected !== undefined
          ? commit.commitHash.toLowerCase() === selected.toLowerCase()
          : false;
        const href = formatRoute({ kind: 'model', repoId, tab: 'card', commit: commit.commitHash });
        return (
          <li key={commit.commitHash} className="model-card-history-item" aria-current={isSelected ? 'true' : undefined}>
            <div className="model-card-commit-row">
              <HashText value={commit.commitHash} label="commit hash" />
              {isSelected ? (
                <span className="ui-badge" data-selected="true">Selected commit</span>
              ) : (
                <a className="model-card-select" href={href}>Select commit</a>
              )}
            </div>
            <p className="model-card-meta">
              <span className="ui-muted">index</span> <span>{String(commit.index)}</span>
              <span className="ui-muted">timestamp</span> <span>{formatTimestamp(commit.timestamp)}</span>
              {commit.changelogURI && <><span className="ui-muted">changelog</span> <span>{commit.changelogURI}</span></>}
            </p>
            <p className="model-card-meta">
              <span className="ui-muted">parentHash</span>
              {isGenesis(commit.parentHash) ? (
                <span>genesis (no parent)</span>
              ) : (
                <code className="ui-identifier">{commit.parentHash}</code>
              )}
            </p>
          </li>
        );
      })}
    </ol>
    {next !== null && (
      <div className="model-card-more">
        <button type="button" className="ui-button" disabled={more === 'busy'} onClick={() => void loadOlder()}>
          {more === 'busy' ? 'Loading older commits…' : 'Show older commits'}
        </button>
        {more === 'error' && <p role="alert">Could not load older commits. Try again.</p>}
      </div>
    )}
    </>
  );
}

function LineageEntry({ entry }: { readonly entry: RepoRef }) {
  return (
    <li className="model-card-lineage-item">
      <RepoIdentity slug={entry.slug} owner={entry.repo.owner} repoId={entry.repoId} />
      <RelationBadge relation={entry.repo.relation} />
    </li>
  );
}

function LineageSection({ state }: { readonly state: ReturnType<typeof useLoad<Lineage>> }) {
  if (state.status === 'loading') return <AsyncState status="loading" message="Loading lineage…" />;
  if (state.status === 'error') {
    return <AsyncState status="error" error={state.error.message} onRetry={state.reload} />;
  }
  const { ancestors, derivatives } = state.data;
  if (ancestors.length === 0 && derivatives.length === 0) {
    return <AsyncState status="empty" message="No base repository or derivatives are recorded." />;
  }
  // Ancestors arrive nearest first; show root first, then downward.
  const rootFirst = [...ancestors].reverse();
  return (
    <div className="model-card-lineage">
      <div>
        <h3>Base lineage</h3>
        {rootFirst.length === 0 ? (
          <p className="ui-muted">No base repository is recorded (genesis).</p>
        ) : (
          <ol className="model-card-lineage-list">
            {rootFirst.map((entry) => <LineageEntry key={entry.repoId} entry={entry} />)}
          </ol>
        )}
      </div>
      <div>
        <h3>Derivatives</h3>
        {derivatives.length === 0 ? (
          <p className="ui-muted">No derivatives are recorded.</p>
        ) : (
          <ul className="model-card-lineage-list">
            {derivatives.map((entry) => <LineageEntry key={entry.repoId} entry={entry} />)}
          </ul>
        )}
      </div>
    </div>
  );
}

interface CardBodyProps {
  readonly repoId: Bytes32;
  readonly commit: Bytes32 | undefined;
}

function CardBody({ repoId, commit }: CardBodyProps) {
  // A repository read supplies the head commit and its verified manifest.
  const repoState = useLoad(h => h.repo(repoId as Hex), [repoId]);
  const historyState = useLoad(h => h.history(repoId as Hex), [repoId]);
  const lineageState = useLoad(h => h.lineage(repoId as Hex), [repoId]);
  // When a commit is selected, resolve it separately and confirm it belongs to this repo.
  const commitState = useLoad<CommitRow | null>(
    h => (commit === undefined
      ? Promise.resolve({ ok: true as const, data: null })
      : h.byCommit(commit as Hex)),
    [commit],
  );

  if (repoState.status === 'loading') {
    return <CardFrame><AsyncState status="loading" message="Loading model card…" /></CardFrame>;
  }
  if (repoState.status === 'error') {
    return (
      <CardFrame>
        <AsyncState status="error" error={repoState.error.message} onRetry={repoState.reload} />
      </CardFrame>
    );
  }
  const row = repoState.data;

  let selectedCommit: Commit | null = row.head;
  let manifestResult: ContentResult | null = row.manifest;
  let selectedNotice: ReactNode = null;
  if (commit !== undefined) {
    if (commitState.status === 'loading') {
      selectedCommit = null;
      manifestResult = null;
      selectedNotice = <AsyncState status="loading" message="Loading commit…" />;
    } else if (commitState.status === 'error') {
      selectedCommit = null;
      manifestResult = null;
      selectedNotice = <AsyncState status="error" error={commitState.error.message} onRetry={commitState.reload} />;
    } else if (commitState.data !== null) {
      const commitRow = commitState.data;
      if (commitRow.repoId.toLowerCase() !== repoId.toLowerCase()) {
        selectedCommit = null;
        manifestResult = null;
        selectedNotice = (
          <Notice tone="warning" title="Commit belongs to another repository">
            <p>This commit is recorded under a different repository and cannot be shown on this card.</p>
          </Notice>
        );
      } else {
        selectedCommit = commitRow.commit;
        manifestResult = commitRow.manifest;
      }
    }
  }

  const selectedHash = commit ?? row.head?.commitHash;

  return (
    <CardFrame>
      <RepoSummary row={row} />
      <section className="model-card-section" aria-label="Selected commit">
        <h2>Selected commit</h2>
        {selectedNotice ?? (selectedCommit ? (
          <CommitDetails commit={selectedCommit} />
        ) : (
          <AsyncState status="empty" message="This repository has no commits yet." />
        ))}
      </section>
      {selectedNotice === null && (
        <ManifestSection manifest={manifestResult} onRetry={commitState.reload} />
      )}
      <section className="model-card-section" aria-label="Commit history">
        <h2>Commit history</h2>
        <HistorySection state={historyState} repoId={repoId} selected={selectedHash} />
      </section>
      <section className="model-card-section" aria-label="Lineage">
        <h2>Lineage</h2>
        <LineageSection state={lineageState} />
      </section>
    </CardFrame>
  );
}

function invalidFrame(message: string) {
  return <InvalidInput message={message} reload={() => { /* static input cannot change on retry */ }} />;
}

/**
 * Model card for one repository. Shows the verified README and manifest, the
 * registry identity and roles, commit history by parentHash, and lineage from
 * baseRepoId and derivatives. All data comes from the Hub context; no network
 * or wallet request is made by this view.
 */
export default function ModelCardView({ repoId, commit }: ModelCardProps) {
  if (!isBytes32(repoId)) return invalidFrame('Invalid repository ID: expected a bytes32 hex value.');
  if (commit !== undefined && !isBytes32(commit)) {
    return invalidFrame('Invalid commit hash: expected a bytes32 hex value.');
  }
  return <CardBody repoId={repoId} commit={commit} />;
}

function CommitResolver({ commitHash }: { readonly commitHash: Bytes32 }) {
  const hub = useHub();
  const state = useLoad(() => hub.byCommit(commitHash as Hex), [hub, commitHash]);

  if (state.status === 'loading') {
    return <CardFrame><AsyncState status="loading" message="Resolving commit…" /></CardFrame>;
  }
  if (state.status === 'error') {
    return (
      <CardFrame>
        <AsyncState status="error" error={state.error.message} onRetry={state.reload} />
      </CardFrame>
    );
  }
  const row = state.data;
  return <ModelCardView repoId={row.repoId} commit={row.commit.commitHash} />;
}

/**
 * Standalone commit view. Resolves a commit hash to its repository through the
 * Hub and renders that repository's model card with the commit selected.
 */
export function CommitView({ commitHash }: CommitViewProps) {
  if (!isBytes32(commitHash)) return invalidFrame('Invalid commit hash: expected a bytes32 hex value.');
  return <CommitResolver commitHash={commitHash} />;
}

// Re-exported for integration code that needs the manifest shape shown here.
export type { Manifest };
