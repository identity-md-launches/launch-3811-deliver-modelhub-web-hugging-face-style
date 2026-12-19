import type { Hex } from 'viem';
import { formatBenchmarkValue, type Attestation, type Benchmark } from '../../chain/reputation';
import { useLoad, type Reputation, type ReputationGroup } from '../../data';
import { Address, AsyncState, HashText, Notice, type Bytes32 } from '../../ui';

/** Props of the Reputation tab. `commit` selects a revision; the repository head is used otherwise. */
export interface ReputationViewProps {
  readonly repoId: Bytes32;
  readonly commit?: Bytes32;
}

/** Permanent trust statement. Rendered in every state, including loading, empty and error. */
export function ReputationWarning() {
  return (
    <Notice tone="warning" title="Records are claims, not audits">
      <p>
        Anyone can deploy a registry. Attestations and benchmarks below are grouped by the identity registry
        they name; a registry address proves nothing about who stands behind it. Every record is a claim made by
        its attester, not an audit, a verdict or an endorsement.
      </p>
    </Notice>
  );
}

/** Formats a benchmark value exactly; out-of-range decimals are labelled instead of guessed. */
export function benchmarkValue(benchmark: Pick<Benchmark, 'value' | 'valueDecimals'>): string {
  try {
    return formatBenchmarkValue(benchmark.value, benchmark.valueDecimals);
  } catch {
    return `invalid value (${benchmark.value.toString()} with ${String(benchmark.valueDecimals)} decimals)`;
  }
}

function formatTime(seconds: bigint): string {
  const ms = Number(seconds) * 1000;
  if (!Number.isFinite(ms) || seconds <= 0n || ms > 8.64e15) return `timestamp ${seconds.toString()}`;
  return new Date(ms).toISOString().replace('.000Z', 'Z');
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/** URIs are untrusted claim pointers: shown as text, never linked or fetched. */
function UriText({ value }: { value: string }) {
  return value ? <code className="ui-identifier reputation-uri">{value}</code> : <span className="ui-muted">none</span>;
}

function AttestationRow({ item }: { item: Attestation }) {
  return (
    <tr>
      <td><Address value={item.attester} label="attester" /></td>
      <td>{item.agentId.toString()}</td>
      <td><HashText value={item.schema} label="schema" /></td>
      <td><HashText value={item.claimHash} label="claim hash" /></td>
      <td><UriText value={item.claimURI} /></td>
      <td>{formatTime(item.timestamp)}</td>
    </tr>
  );
}

function BenchmarkRow({ item }: { item: Benchmark }) {
  return (
    <tr>
      <td>{item.benchmarkTag || <span className="ui-muted">untagged</span>}</td>
      <td><data value={benchmarkValue(item)}>{benchmarkValue(item)}</data></td>
      <td><Address value={item.attester} label="attester" /></td>
      <td>{item.agentId.toString()} → {item.subjectAgentId.toString()}</td>
      <td><Address value={item.reputationRegistry} label="reputation registry" /></td>
      <td>{item.feedbackIndex.toString()}</td>
      <td><HashText value={item.resultHash} label="result hash" /></td>
      <td><UriText value={item.resultURI} /></td>
      <td>{formatTime(item.timestamp)}</td>
    </tr>
  );
}

function RegistryGroup({ group }: { group: ReputationGroup }) {
  const { attestations, benchmarks } = group;
  return (
    <section className="reputation-group" aria-label={`Registry ${group.identityRegistry}`}>
      <h3>
        <span className="ui-muted">Identity registry </span>
        <Address value={group.identityRegistry} label="identity registry" />
      </h3>
      <p className="reputation-counts">
        {plural(attestations.length, 'attestation')}, {plural(benchmarks.length, 'benchmark')} claimed under this
        registry
      </p>
      {attestations.length > 0 && (
        <div className="ui-table-scroll">
          <table>
            <caption>Attestations (claims)</caption>
            <thead>
              <tr><th>Attester</th><th>Agent</th><th>Schema</th><th>Claim hash</th><th>Claim URI</th><th>Time</th></tr>
            </thead>
            <tbody>{attestations.map((a, i) => <AttestationRow key={i} item={a} />)}</tbody>
          </table>
        </div>
      )}
      {benchmarks.length > 0 && (
        <div className="ui-table-scroll">
          <table>
            <caption>Benchmarks (claims)</caption>
            <thead>
              <tr>
                <th>Tag</th><th>Value</th><th>Attester</th><th>Agent → subject</th><th>Reputation registry</th>
                <th>Feedback index</th><th>Result hash</th><th>Result URI</th><th>Time</th>
              </tr>
            </thead>
            <tbody>{benchmarks.map((b, i) => <BenchmarkRow key={i} item={b} />)}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function FailedIndexes({ failed }: { failed: Reputation['failed'] }) {
  return (
    <ul className="reputation-failed">
      {failed.attestations.length > 0 && (
        <li>Failed attestation indexes: {failed.attestations.join(', ')}</li>
      )}
      {failed.benchmarks.length > 0 && (
        <li>Failed benchmark indexes: {failed.benchmarks.join(', ')}</li>
      )}
    </ul>
  );
}

/** Renders a loaded reputation snapshot. Exported for reuse by other views and tests. */
export function ReputationRecords({ data, onRetry }: { data: Reputation; onRetry: () => void }) {
  const loaded = data.groups.reduce((n, g) => n + g.attestations.length + g.benchmarks.length, 0);
  const failedCount = data.failed.attestations.length + data.failed.benchmarks.length;
  const total = loaded + failedCount;
  const attestationTotal = data.groups.reduce((n, g) => n + g.attestations.length, 0);
  const benchmarkTotal = data.groups.reduce((n, g) => n + g.benchmarks.length, 0);
  const groups = data.groups.map(g => <RegistryGroup key={g.identityRegistry} group={g} />);
  const summary = (
    <p className="reputation-summary">
      {plural(attestationTotal, 'attestation')} and {plural(benchmarkTotal, 'benchmark')} across{' '}
      {data.groups.length} registry {data.groups.length === 1 ? 'address' : 'addresses'}
    </p>
  );
  if (total === 0) return <AsyncState status="empty" message="No attestations or benchmarks for this commit." />;
  if (failedCount > 0) {
    return (
      <AsyncState status="partial" loaded={loaded} total={total} onRetry={onRetry}
        message="Some records could not be read; their indexes are listed below.">
        <FailedIndexes failed={data.failed} />
        {summary}
        {groups}
      </AsyncState>
    );
  }
  return <AsyncState status="ready">{summary}{groups}</AsyncState>;
}

function CommitReputation({ repoId, commitHash }: { repoId: Bytes32; commitHash: Hex }) {
  // The hub resolves the commit through the ModelRegistry and refuses it, before any adapter
  // read, unless its repoId is this route's repository.
  const state = useLoad(h => h.reputation(commitHash, repoId as Hex), [commitHash, repoId]);
  return (
    <>
      <p className="reputation-commit">
        <span className="ui-muted">Commit </span><HashText value={commitHash} label="commit hash" />
      </p>
      {state.status === 'loading' && <AsyncState status="loading" message="Loading reputation records…" />}
      {state.status === 'error' && state.error.code === 'WRONG_REPO' && (
        <Notice tone="warning" title="Commit belongs to another repository">
          <p>
            The registry records this commit under a different repoId, so no claims are shown for it here.
            Choose a commit from this repository's history.
          </p>
        </Notice>
      )}
      {state.status === 'error' && state.error.code !== 'WRONG_REPO' && (
        <AsyncState status="error" error={state.error.message} onRetry={state.reload} />
      )}
      {state.status === 'success' && <ReputationRecords data={state.data} onRetry={state.reload} />}
    </>
  );
}

function HeadReputation({ repoId }: { repoId: Bytes32 }) {
  const state = useLoad(h => h.repo(repoId), [repoId]);
  if (state.status === 'loading') return <AsyncState status="loading" message="Loading repository head…" />;
  if (state.status === 'error') return <AsyncState status="error" error={state.error.message} onRetry={state.reload} />;
  if (state.data.head === null) return <AsyncState status="empty" message="This repository has no commits yet." />;
  return <CommitReputation repoId={repoId} commitHash={state.data.head.commitHash} />;
}

/** Reputation tab: attestations and benchmarks for the selected commit, grouped by registry address. */
export default function ReputationView({ repoId, commit }: ReputationViewProps) {
  return (
    <div className="reputation-view">
      <h2>Reputation</h2>
      <ReputationWarning />
      {commit !== undefined ? <CommitReputation repoId={repoId} commitHash={commit} /> : <HeadReputation repoId={repoId} />}
    </div>
  );
}
