import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { zeroAddress, zeroHash, type Address, type Hex } from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HubProvider, type Commit, type CommitRow, type ContentSuccess,
  type Hub, type HubResult, type Lineage, type Repo, type RepoRef, type RepoRow,
} from '../../data';
import type { ContentError } from '../../content';
import type { Manifest } from '../../manifest';
import { createFakeHub } from '../../data/testing';
import ModelCardView, { CommitView } from './index';
import '../../../test/patience';

const repoId = `0x${'11'.repeat(32)}` as Hex;
const repoId2 = `0x${'22'.repeat(32)}` as Hex;
const commitHash = `0x${'33'.repeat(32)}` as Hex;
const parentHash = `0x${'44'.repeat(32)}` as Hex;
const mergeParent = `0x${'55'.repeat(32)}` as Hex;
const owner = `0x${'aa'.repeat(20)}` as Address;
const maintainer = `0x${'bb'.repeat(20)}` as Address;
const pendingOwner = `0x${'cc'.repeat(20)}` as Address;
const otherOwner = `0x${'dd'.repeat(20)}` as Address;

const noFetch = vi.fn(() => { throw new Error('The model card view must not fetch directly.'); });

beforeEach(() => {
  vi.stubGlobal('fetch', noFetch);
  noFetch.mockClear();
});

afterEach(() => {
  cleanup();
  expect(noFetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

function makeManifest(overrides: Partial<Manifest> = {}): Manifest {
  return {
    schema: 'modelhub.manifest/1',
    name: 'Test Model',
    license: 'apache-2.0',
    links: [{ rel: 'homepage', href: 'https://example.test/model' }],
    hardware: { minRamGb: 8, minVramGb: 12, accelerators: ['cuda'], notes: 'One GPU' },
    readme: { uri: 'ipfs://bafyreadme', sha256: 'a'.repeat(64) },
    mergeParents: [mergeParent],
    builds: [{
      id: 'q4', format: 'gguf', quantization: 'Q4_K_M', sizeBytes: 1024,
      sha256: 'b'.repeat(64), shards: [],
    }],
    ...overrides,
  };
}

function makeContent(overrides: Partial<ContentSuccess> = {}): ContentSuccess {
  return {
    ok: true,
    identifier: { kind: 'ipfs', id: 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi' },
    retrieval: 'gateway',
    verification: 'verified',
    manifest: makeManifest(),
    readme: { status: 'verified', text: '# Card README\n\nVerified readme body.' , source: 'embedded' },
    ...overrides,
  };
}

const contentError: ContentError = {
  ok: false, code: 'README_INTEGRITY', message: 'Embedded README failed SHA-256 verification',
};

function makeRepo(overrides: Partial<Repo> = {}): Repo {
  return {
    owner, pendingOwner, maintainer, roleEpoch: 7n, createdAt: 1_700_000_000n,
    commitCount: 2n, relation: 1, baseRepoId: repoId2, headCommitHash: commitHash,
    ...overrides,
  };
}

function makeCommit(overrides: Partial<Commit> = {}): Commit {
  return {
    commitHash, parentHash, repoId, index: 1n, timestamp: 1_700_000_100n,
    author: owner, manifestCID: 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi',
    changelogURI: 'https://example.test/log', ...overrides,
  };
}

function makeRepoRow(overrides: Partial<RepoRow> = {}): RepoRow {
  return {
    repoId, slug: 'org/model', repo: makeRepo(), head: makeCommit(),
    manifest: makeContent(), ...overrides,
  };
}

function makeCommitRow(overrides: Partial<CommitRow> = {}): CommitRow {
  return {
    repoId, slug: 'org/model', repo: makeRepo(), commit: makeCommit(),
    manifest: makeContent(), ...overrides,
  };
}

function makeParentRef(): RepoRef {
  return { repoId: repoId2, slug: 'base/model', repo: makeRepo({ owner: otherOwner, relation: 0, baseRepoId: zeroHash }) };
}

function makeDerivativeRef(): RepoRef {
  return {
    repoId: `0x${'66'.repeat(32)}` as Hex, slug: 'org/derivative',
    repo: makeRepo({ owner: otherOwner, relation: 1, baseRepoId: repoId }),
  };
}

function makeLineage(overrides: Partial<Lineage> = {}): Lineage {
  return { ancestors: [makeParentRef()], derivatives: [makeDerivativeRef()], ...overrides };
}

function wrap(hub: Hub): (props: { children: ReactNode }) => ReactNode {
  return ({ children }) => <HubProvider hub={hub}>{children}</HubProvider>;
}

const fullHub = (overrides: Partial<Hub> = {}) => createFakeHub({
  repo: async () => ({ ok: true, data: makeRepoRow() }),
  byCommit: async () => ({ ok: true, data: makeCommitRow() }),
  history: async () => ({ ok: true, data: { total: 2n, next: null, commits: [makeCommit(), makeCommit({
    commitHash: parentHash, parentHash: zeroHash, index: 0n,
    author: otherOwner, manifestCID: 'bafyparent',
  })] } }),
  lineage: async () => ({ ok: true, data: makeLineage() }),
  ...overrides,
});

describe('ModelCardView', () => {
  it('shows the permanent registry and lineage statements while loading', async () => {
    const pending = new Promise<HubResult<RepoRow>>(() => { /* never settles */ });
    const hub = fullHub({ repo: () => pending });
    render(<ModelCardView repoId={repoId} />, { wrapper: wrap(hub) });
    expect(screen.getAllByText('registry: ownerless').length).toBeGreaterThan(0);
    expect(screen.getByText(/a parent never endorses a derivative/i)).toBeTruthy();
    expect(screen.getByText(/mergeParents are unverified claims/i)).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('Loading model card…');
  });

  it('renders the verified README, roles, history links and lineage with owners beside slugs', async () => {
    const hub = fullHub();
    render(<ModelCardView repoId={repoId} />, { wrapper: wrap(hub) });

    await screen.findByText('Verified readme body.');
    expect(screen.getByRole('heading', { name: 'Card README' })).toBeTruthy();
    expect(screen.getAllByText('registry: ownerless').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/slugs are first-come and prove nothing/i).length).toBeGreaterThanOrEqual(3);

    // Repository roles and epoch.
    expect(screen.getAllByText(maintainer).length).toBeGreaterThan(0);
    expect(screen.getAllByText(pendingOwner).length).toBeGreaterThan(0);
    expect(screen.getByText(String(7n))).toBeTruthy();
    expect(screen.getAllByText(owner).length).toBeGreaterThan(0);

    // Manifest summary and mergeParents claim warning.
    expect(screen.getByText('Test Model')).toBeTruthy();
    expect(screen.getByText('apache-2.0')).toBeTruthy();
    expect(screen.getByText(/mergeParents are unverified claims/i)).toBeTruthy();
    expect(screen.getByText(mergeParent)).toBeTruthy();

    // Commit history selects commits through the model route query.
    const selectLinks = screen.getAllByRole('link', { name: 'Select commit' });
    expect(selectLinks).toHaveLength(1);
    expect(selectLinks[0]!.getAttribute('href')).toBe(`#/model/${repoId}?commit=${parentHash}`);
    expect(screen.getByRole('heading', { name: 'Selected commit' })).toBeTruthy();
    expect(screen.getByText('Selected commit', { selector: '.ui-badge' })).toBeTruthy();
    expect(screen.getAllByText(parentHash).length).toBeGreaterThan(0);

    // Lineage shows ancestors and derivatives with their owners beside the slug.
    expect(screen.getByRole('link', { name: 'base/model' }).getAttribute('href')).toBe(`#/model/${repoId2}`);
    expect(screen.getByRole('link', { name: 'org/derivative' }).getAttribute('href'))
      .toBe(`#/model/0x${'66'.repeat(32)}`);
    expect(screen.getAllByText(otherOwner).length).toBeGreaterThanOrEqual(2);
  });

  it('shows a selected commit resolved by commit hash and marks it selected', async () => {
    const byCommit = vi.fn(async (hash: Hex) => ({
      ok: true as const,
      data: makeCommitRow({
        commit: makeCommit({ commitHash: hash, manifestCID: 'bafyselected' }),
        manifest: makeContent({ readme: { status: 'verified' as const, text: 'Selected readme text.', source: 'embedded' as const } }),
      }),
    }));
    const hub = fullHub({ byCommit });
    render(<ModelCardView repoId={repoId} commit={parentHash} />, { wrapper: wrap(hub) });

    await screen.findByText('Selected readme text.');
    expect(byCommit).toHaveBeenCalledWith(parentHash);
    expect(screen.getByText('bafyselected')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Selected commit' })).toBeTruthy();
    expect(screen.getByText('Selected commit', { selector: '.ui-badge' })).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Select commit' });
    expect(link.getAttribute('href')).toBe(`#/model/${repoId}?commit=${commitHash}`);
  });

  it('rejects a selected commit that belongs to another repository', async () => {
    const hub = fullHub({
      byCommit: async () => ({
        ok: true,
        data: makeCommitRow({ repoId: `0x${'99'.repeat(32)}` as Hex, commit: makeCommit({ repoId: `0x${'99'.repeat(32)}` as Hex }) }),
      }),
    });
    render(<ModelCardView repoId={repoId} commit={commitHash} />, { wrapper: wrap(hub) });
    await screen.findByText(/belongs to another repository/i);
    expect(screen.queryByText('Verified readme body.')).toBeNull();
  });

  it('handles an empty repository with no commits or manifest', async () => {
    const hub = fullHub({
      repo: async () => ({
        ok: true,
        data: makeRepoRow({ head: null, manifest: null, repo: makeRepo({ commitCount: 0n, headCommitHash: zeroHash, baseRepoId: zeroHash }) }),
      }),
      history: async () => ({ ok: true, data: { total: 0n, next: null, commits: [] } }),
      lineage: async () => ({ ok: true, data: { ancestors: [], derivatives: [] } }),
    });
    render(<ModelCardView repoId={repoId} />, { wrapper: wrap(hub) });
    await screen.findByText('This repository has no commits yet.');
    expect(screen.getByText('No commits recorded for this repository.')).toBeTruthy();
    expect(screen.getByText('No base repository or derivatives are recorded.')).toBeTruthy();
    expect(screen.getAllByText('registry: ownerless').length).toBeGreaterThan(0);
    expect(screen.getByText(/a parent never endorses a derivative/i)).toBeTruthy();
  });

  it('shows a partial state when the manifest fails verification but the repo loaded', async () => {
    const hub = fullHub({
      repo: async () => ({ ok: true, data: makeRepoRow({ manifest: contentError }) }),
    });
    render(<ModelCardView repoId={repoId} />, { wrapper: wrap(hub) });
    await screen.findByText(/Loaded 1 of 2 records/);
    expect(screen.getByText(/Verified manifest unavailable: Embedded README failed SHA-256 verification/)).toBeTruthy();
    expect(screen.queryByText('Verified readme body.')).toBeNull();
    // Repository identity is still displayed.
    expect(screen.getByRole('link', { name: 'org/model' })).toBeTruthy();
  });

  it('shows README absent and unavailable states without rendering unverified text', async () => {
    const hub = fullHub({
      repo: async () => ({
        ok: true,
        data: makeRepoRow({ manifest: makeContent({ readme: { status: 'absent' } }) }),
      }),
    });
    const { unmount } = render(<ModelCardView repoId={repoId} />, { wrapper: wrap(hub) });
    await screen.findByText('This manifest references no README.');
    unmount();

    const unavailable = fullHub({
      repo: async () => ({
        ok: true,
        data: makeRepoRow({ manifest: makeContent({ readme: { status: 'unavailable' } }) }),
      }),
    });
    render(<ModelCardView repoId={repoId} />, { wrapper: wrap(unavailable) });
    await screen.findByText(/verified content was not available in this bundle/i);
    expect(screen.queryByRole('heading', { name: 'Card README' })).toBeNull();
  });

  it('shows an error with retry when the repository fails, then renders after retry', async () => {
    const repo = vi.fn()
      .mockResolvedValueOnce({ ok: false as const, error: { code: 'READ_FAILED' as const, message: 'rpc offline' } })
      .mockResolvedValue({ ok: true as const, data: makeRepoRow() });
    const hub = fullHub({ repo });
    render(<ModelCardView repoId={repoId} />, { wrapper: wrap(hub) });
    await screen.findByText('rpc offline');
    expect(screen.getAllByText('registry: ownerless').length).toBeGreaterThan(0);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    });
    await screen.findByText('Verified readme body.');
    expect(repo).toHaveBeenCalledTimes(2);
  });

  it('keeps repository data when history or lineage fails and retries those reads', async () => {
    const history = vi.fn()
      .mockResolvedValueOnce({ ok: false as const, error: { code: 'READ_FAILED' as const, message: 'history failed' } })
      .mockResolvedValue({ ok: true as const, data: { total: 1n, next: null, commits: [makeCommit()] } });
    const lineage = vi.fn()
      .mockResolvedValueOnce({ ok: false as const, error: { code: 'READ_FAILED' as const, message: 'lineage failed' } })
      .mockResolvedValue({ ok: true as const, data: makeLineage() });
    const hub = fullHub({ history, lineage });
    render(<ModelCardView repoId={repoId} />, { wrapper: wrap(hub) });
    await screen.findByText('Verified readme body.');
    await screen.findByText('history failed');
    await screen.findByText('lineage failed');
    const retries = screen.getAllByRole('button', { name: 'Retry' });
    expect(retries).toHaveLength(2);
    await act(async () => {
      for (const button of retries) fireEvent.click(button);
    });
    await screen.findByText('org/derivative');
    expect(history).toHaveBeenCalledTimes(2);
    expect(lineage).toHaveBeenCalledTimes(2);
  });

  it('rejects invalid repository and commit identifiers without loading', async () => {
    const repo = vi.fn();
    const hub = fullHub({ repo });
    render(<ModelCardView repoId="not-a-repo" />, { wrapper: wrap(hub) });
    expect(screen.getByText(/Invalid repository ID/)).toBeTruthy();
    cleanup();
    render(<ModelCardView repoId={repoId} commit="0x1234" />, { wrapper: wrap(hub) });
    expect(screen.getByText(/Invalid commit hash/)).toBeTruthy();
    expect(repo).not.toHaveBeenCalled();
  });

  it('notes zero pending owner and handles mergeParents without a list', async () => {
    const hub = fullHub({
      repo: async () => ({
        ok: true,
        data: makeRepoRow({
          repo: makeRepo({ pendingOwner: zeroAddress }),
          manifest: makeContent({ manifest: makeManifest({ mergeParents: undefined }) }),
        }),
      }),
    });
    render(<ModelCardView repoId={repoId} />, { wrapper: wrap(hub) });
    await screen.findByText('No mergeParents are claimed.');
    expect(screen.getByText('(none set)')).toBeTruthy();
    expect(screen.getAllByText(/mergeParents are unverified claims/i).length).toBeGreaterThanOrEqual(1);
  });
});

describe('CommitView', () => {
  it('resolves a commit hash to its repository and shows the model card', async () => {
    const byCommit = vi.fn(async () => ({ ok: true as const, data: makeCommitRow() }));
    const hub = fullHub({ byCommit });
    render(<CommitView commitHash={commitHash} />, { wrapper: wrap(hub) });
    await screen.findByText('Verified readme body.');
    expect(byCommit).toHaveBeenCalledWith(commitHash);
    expect(screen.getByRole('link', { name: 'org/model' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Selected commit' })).toBeTruthy();
    expect(screen.getByText('Selected commit', { selector: '.ui-badge' })).toBeTruthy();
    expect(screen.getAllByText(owner).length).toBeGreaterThan(0);
  });

  it('shows loading and error states when resolving the commit', async () => {
    let resolve!: (value: HubResult<CommitRow>) => void;
    const pending = new Promise<HubResult<CommitRow>>(r => { resolve = r; });
    const hub = fullHub({ byCommit: () => pending });
    render(<CommitView commitHash={commitHash} />, { wrapper: wrap(hub) });
    expect(screen.getByRole('status').textContent).toBe('Resolving commit…');
    expect(screen.getAllByText('registry: ownerless').length).toBeGreaterThan(0);
    expect(screen.getByText(/a parent never endorses a derivative/i)).toBeTruthy();
    await act(async () => {
      resolve({ ok: false, error: { code: 'NOT_FOUND', message: 'Commit not found' } });
    });
    await screen.findByText('Commit not found');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  });

  it('rejects an invalid commit hash', () => {
    const hub = fullHub();
    render(<CommitView commitHash="0xnothex" />, { wrapper: wrap(hub) });
    expect(screen.getByText(/Invalid commit hash/)).toBeTruthy();
  });
});
