import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Hex } from 'viem';
import type { Attestation, Benchmark } from '../../chain/reputation';
import { HubProvider, type Hub, type HubResult, type Reputation, type RepoRow } from '../../data';
import { createFakeHub } from '../../data/testing';
import ReputationView, { benchmarkValue } from './index';
import '../../../test/patience';

const repoId = `0x${'11'.repeat(32)}` as Hex;
const head = `0x${'aa'.repeat(32)}` as Hex;
const other = `0x${'bb'.repeat(32)}` as Hex;
const regA = '0x00000000000000000000000000000000000000a1' as const;
const regB = '0x00000000000000000000000000000000000000b2' as const;
const attester = '0x00000000000000000000000000000000000000c3' as const;

const attestation = (identityRegistry: `0x${string}`, claimURI = 'ipfs://claim'): Attestation => ({
  identityRegistry, agentId: 7n, attester, commitHash: head, schema: `0x${'01'.repeat(32)}`,
  claimHash: `0x${'02'.repeat(32)}`, timestamp: 1_700_000_000n, claimURI,
});
const benchmark = (identityRegistry: `0x${string}`, value: bigint, valueDecimals: number): Benchmark => ({
  identityRegistry, reputationRegistry: regB, agentId: 7n, subjectAgentId: 9n, attester, commitHash: head,
  value, valueDecimals, feedbackIndex: 3n, timestamp: 1_700_000_000n, resultHash: `0x${'03'.repeat(32)}`,
  benchmarkTag: 'mmlu', resultURI: 'ar://result',
});

const repoRow = (h: Hex | null) => ({ ok: true, data: { repoId, slug: 'x', head: h && { commitHash: h }, manifest: null } as unknown as RepoRow }) as HubResult<RepoRow>;
const ok = (data: Reputation): HubResult<Reputation> => ({ ok: true, data });

const noFetch = vi.fn(() => { throw new Error('Tests must not access the network.'); });
beforeEach(() => vi.stubGlobal('fetch', noFetch));
afterEach(() => {
  cleanup();
  expect(noFetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

function show(hub: Hub, commit?: Hex) {
  return render(<HubProvider hub={hub}><ReputationView repoId={repoId} commit={commit} /></HubProvider>);
}
function expectWarning() {
  const text = screen.getAllByRole('alert').map(e => e.textContent).join(' ');
  expect(text).toContain('Anyone can deploy a registry');
  expect(text).toContain('claims, not audits');
}

describe('ReputationView', () => {
  it('shows loading with the warning, then groups records by registry for the head commit', async () => {
    let resolve!: (r: HubResult<Reputation>) => void;
    const reputation = vi.fn(() => new Promise<HubResult<Reputation>>(r => { resolve = r; }));
    const hub = createFakeHub({ repo: vi.fn(async () => repoRow(head)), reputation });
    show(hub);
    expect(screen.getByText('Loading repository head…')).toBeTruthy();
    expectWarning();
    await screen.findByText('Loading reputation records…');
    expect(reputation).toHaveBeenCalledWith(head, repoId);
    resolve(ok({
      groups: [
        { identityRegistry: regA, attestations: [attestation(regA), attestation(regA, '')], benchmarks: [benchmark(regA, -1234n, 2)] },
        { identityRegistry: regB, attestations: [], benchmarks: [benchmark(regB, 5n, 0)] },
      ],
      failed: { attestations: [], benchmarks: [] },
    }));
    const groupA = await screen.findByRole('region', { name: `Registry ${regA}` });
    const groupB = screen.getByRole('region', { name: `Registry ${regB}` });
    expect(groupA.querySelector('h3')?.textContent).toContain(regA);
    expect(groupA.textContent).toContain('2 attestations, 1 benchmark');
    expect(groupA.textContent).toContain('-12.34');
    expect(groupB.querySelector('h3')?.textContent).toContain(regB);
    expect(groupB.textContent).toContain('0 attestations, 1 benchmark');
    expect(screen.getByText(/2 attestations and 2 benchmarks across 2 registry addresses/).textContent).toBeTruthy();
    // URIs are untrusted text, never links.
    expect(groupA.querySelector('a')).toBeNull();
    expectWarning();
  });

  it('uses the given commit without reading the repository head', async () => {
    const repo = vi.fn(async () => repoRow(head));
    const reputation = vi.fn(async () => ok({ groups: [], failed: { attestations: [], benchmarks: [] } }));
    show(createFakeHub({ repo, reputation }), other);
    await screen.findByText('No attestations or benchmarks for this commit.');
    expect(reputation).toHaveBeenCalledWith(other, repoId);
    expect(repo).not.toHaveBeenCalled();
    expectWarning();
  });

  it('shows the repository mismatch and no claims when the commit belongs elsewhere', async () => {
    const reputation = vi.fn(async () => ({
      ok: false as const, error: { code: 'WRONG_REPO' as const, message: 'Commit belongs to another repository' },
    }));
    show(createFakeHub({ reputation }), other);
    expect(await screen.findByText(/Commit belongs to another repository/)).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expectWarning();
  });

  it('shows an empty repository with the warning', async () => {
    const reputation = vi.fn();
    show(createFakeHub({ repo: async () => repoRow(null), reputation }));
    await screen.findByText('This repository has no commits yet.');
    expect(reputation).not.toHaveBeenCalled();
    expectWarning();
  });

  it('names failed indexes in a partial result and retries', async () => {
    const reputation = vi.fn(async () => ok({
      groups: [{ identityRegistry: regA, attestations: [attestation(regA)], benchmarks: [] }],
      failed: { attestations: [1, 4], benchmarks: [0] },
    }));
    show(createFakeHub({ reputation }), head);
    await screen.findByText('Failed attestation indexes: 1, 4');
    expect(screen.getByText('Failed benchmark indexes: 0')).toBeTruthy();
    expect(screen.getByText('Loaded 1 of 4 records.')).toBeTruthy();
    expect(screen.getByRole('region', { name: `Registry ${regA}` })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry missing records' }));
    await waitFor(() => expect(reputation).toHaveBeenCalledTimes(2));
    expectWarning();
  });

  it('shows all-failed reads as partial with zero loaded', async () => {
    show(createFakeHub({ reputation: async () => ok({ groups: [], failed: { attestations: [0], benchmarks: [] } }) }), head);
    await screen.findByText('Failed attestation indexes: 0');
    expect(screen.getByText('Loaded 0 of 1 records.')).toBeTruthy();
  });

  it('shows errors from the reputation read and recovers on retry', async () => {
    const reputation = vi.fn()
      .mockResolvedValueOnce({ ok: false, error: { code: 'READ_FAILED', message: 'rpc down' } })
      .mockResolvedValueOnce(ok({ groups: [], failed: { attestations: [], benchmarks: [] } }));
    show(createFakeHub({ reputation }), head);
    await screen.findByText('rpc down');
    expectWarning();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByText('No attestations or benchmarks for this commit.');
  });

  it('shows errors from the repository read with the warning', async () => {
    show(createFakeHub());
    await screen.findByText('No fixture configured');
    expectWarning();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  });
});

describe('benchmarkValue', () => {
  it('formats exactly through formatBenchmarkValue and labels invalid decimals', () => {
    expect(benchmarkValue({ value: 5n, valueDecimals: 3 })).toBe('0.005');
    expect(benchmarkValue({ value: 10n, valueDecimals: 300 })).toContain('invalid value');
  });
});

