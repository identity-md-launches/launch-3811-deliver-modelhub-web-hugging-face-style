import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { toHex, zeroHash, type Hex } from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HubProvider, type ContentResult, type Hub, type HubResult, type RepoPage, type RepoRow } from '../../data';
import { createFakeHub } from '../../data/testing';
import type { Manifest } from '../../manifest/types';
import type { ExplorerQuery } from '../../ui';
import ExplorerView, { EXPLORER_PAGE_SIZE, matches } from './index';
import '../../../test/patience';

const owner = '0x733e096be00cd6c20ef0ee06258f4bf48ff3324b' as const;
const otherOwner = '0xfd79f7f9e45f8cdafa5950c000f3a83a83fac026' as const;
const id = (n: number) => toHex(n, { size: 32 });
const noFetch = vi.fn(() => { throw new Error('Tests must not access the network.'); });

function manifest(builds: Manifest['builds'], minVramGb: number | null): ContentResult {
  return {
    ok: true,
    identifier: { kind: 'ipfs', id: 'bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy' },
    retrieval: 'gateway',
    verification: 'verified',
    readme: { status: 'absent' },
    manifest: {
      schema: 'modelhub.manifest/1', name: 'Model', license: 'apache-2.0', links: [],
      hardware: { minRamGb: 8, minVramGb, accelerators: [], notes: '' },
      builds,
    },
  };
}

const build = (format: string, quantization?: string): Manifest['builds'][number] => ({
  id: `${format}-${quantization ?? 'full'}`, format, ...(quantization ? { quantization } : {}),
  sizeBytes: 1, sha256: 'a'.repeat(64), shards: [],
});

function row(n: number, slug: string, relation: number, content: ContentResult | null, who: `0x${string}` = owner): RepoRow {
  const repoId = id(n);
  return {
    repoId, slug,
    repo: {
      owner: who, pendingOwner: zeroHash.slice(0, 42) as `0x${string}`, maintainer: who, roleEpoch: 0n,
      createdAt: 1n, commitCount: content ? 1n : 0n, relation, baseRepoId: zeroHash, headCommitHash: content ? id(1000 + n) : zeroHash,
    },
    head: content ? {
      commitHash: id(1000 + n), parentHash: zeroHash, repoId, index: 0n, timestamp: 1n, author: who,
      manifestCID: 'bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy', changelogURI: '',
    } : null,
    manifest: content,
  };
}

const base = row(1, 'acme/base', 0, manifest([build('safetensors')], 24));
const quant = row(2, 'acme/base-q4', 2, manifest([build('gguf', 'Q4_K_M'), build('gguf', 'Q8_0')], null), otherOwner);
const broken = row(3, 'mallory/broken', 1, { ok: false, code: 'INVALID_MANIFEST', message: 'schema mismatch' });
const empty = row(4, 'acme/empty', 0, null);
const all = [base, quant, broken, empty];

function show(hub: Hub, query: ExplorerQuery = {}) {
  return render(<HubProvider hub={hub}><ExplorerView query={query} /></HubProvider>);
}
const page = (rows: RepoRow[], total = BigInt(rows.length)): HubResult<RepoPage> => ({ ok: true, data: { total, rows, failed: [] } });
const cards = () => screen.queryAllByRole('listitem').map(li => li.getAttribute('data-repo-id'));

beforeEach(() => {
  vi.stubGlobal('fetch', noFetch);
  window.location.hash = '';
});
afterEach(() => {
  cleanup();
  expect(noFetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe('matches', () => {
  it('applies relation, format, quantization (same build) and minVramGb', () => {
    expect(all.filter(r => matches(r, {})).length).toBe(4);
    expect(all.filter(r => matches(r, { relation: 'QUANTIZED' }))).toEqual([quant]);
    expect(all.filter(r => matches(r, { format: 'GGUF' }))).toEqual([quant]);
    expect(all.filter(r => matches(r, { format: 'gguf', quant: 'q8_0' }))).toEqual([quant]);
    expect(all.filter(r => matches(r, { format: 'safetensors', quant: 'Q8_0' }))).toEqual([]);
    // null minVramGb is kept; 24 is not above 24, but is above 16.
    expect(all.filter(r => matches(r, { vram: 24 }))).toEqual([base, quant]);
    expect(all.filter(r => matches(r, { vram: 16 }))).toEqual([quant]);
  });
});

describe('ExplorerView', () => {
  it('shows loading, then every repo with its owner, relation, formats and VRAM; failed manifests stay listed', async () => {
    let resolve!: (value: HubResult<RepoPage>) => void;
    const repos = vi.fn(() => new Promise<HubResult<RepoPage>>(r => { resolve = r; }));
    show(createFakeHub({ repos }));
    expect(screen.getByText('Loading repositories…')).toBeTruthy();
    expect(repos).toHaveBeenCalledWith(0, EXPLORER_PAGE_SIZE);
    resolve(page(all));
    await waitFor(() => expect(cards()).toEqual([base.repoId, quant.repoId, broken.repoId, empty.repoId]));

    const quantCard = screen.getByText('acme/base-q4').closest('li')!;
    expect(within(quantCard).getByText(otherOwner)).toBeTruthy();
    expect(within(quantCard).getByLabelText('Relation: QUANTIZED')).toBeTruthy();
    expect(within(quantCard).getByText('gguf')).toBeTruthy();
    expect(within(quantCard).getByText('Q4_K_M, Q8_0')).toBeTruthy();
    expect(within(quantCard).getByText('min VRAM: not stated')).toBeTruthy();
    expect(within(screen.getByText('acme/base').closest('li')!).getByText('min VRAM: 24 GB')).toBeTruthy();

    const brokenCard = screen.getByText('mallory/broken').closest('li')!;
    expect(within(brokenCard).getByText(owner)).toBeTruthy();
    expect(brokenCard.querySelector('[data-unverified="true"]')?.textContent).toContain('schema mismatch');
    expect(screen.getByText(/failed verification/)).toBeTruthy();
    expect(within(screen.getByText('acme/empty').closest('li')!).getByText('No commits yet.')).toBeTruthy();
    expect(screen.getAllByText('slugs are first-come and prove nothing')).toHaveLength(4);
  });

  it('shows the empty state for a registry with no repositories', async () => {
    show(createFakeHub({ repos: async () => page([]) }));
    expect(await screen.findByText('No repositories are registered yet.')).toBeTruthy();
  });

  it('shows an error with retry', async () => {
    const repos = vi.fn<Hub['repos']>()
      .mockResolvedValueOnce({ ok: false, error: { code: 'READ_FAILED', message: 'RPC down' } })
      .mockResolvedValueOnce(page([base]));
    show(createFakeHub({ repos }));
    expect(await screen.findByText('RPC down')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(cards()).toEqual([base.repoId]));
    expect(repos).toHaveBeenCalledTimes(2);
  });

  it('shows partial results and pages through the registry', async () => {
    const repos = vi.fn<Hub['repos']>(async offset =>
      page(offset === 0 ? [base, quant] : [broken], BigInt(EXPLORER_PAGE_SIZE + 1)));
    show(createFakeHub({ repos }));
    await waitFor(() => expect(cards()).toEqual([base.repoId, quant.repoId]));
    expect(screen.getByText(`Loaded 2 of ${EXPLORER_PAGE_SIZE + 1} records.`)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Previous page' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(cards()).toEqual([broken.repoId]));
    expect(repos).toHaveBeenLastCalledWith(EXPLORER_PAGE_SIZE, EXPLORER_PAGE_SIZE);
    expect((screen.getByRole('button', { name: 'Next page' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('filters the loaded page from the route query and notes unverified manifests', async () => {
    show(createFakeHub({ repos: async () => page(all) }), { format: 'gguf', vram: 8 });
    await waitFor(() => expect(cards()).toEqual([quant.repoId]));
    expect(screen.getByText(/cannot match the format, quantization or VRAM filters/)).toBeTruthy();
    cleanup();
    show(createFakeHub({ repos: async () => page(all) }), { relation: 'MERGE' });
    expect(await screen.findByText('No repositories on this page match these filters.')).toBeTruthy();
  });

  it('searches by exact slug through bySlug', async () => {
    const bySlug = vi.fn<Hub['bySlug']>(async slug => slug === 'acme/base'
      ? { ok: true, data: base }
      : { ok: false, error: { code: 'NOT_FOUND', message: 'Repository not found' } });
    const repos = vi.fn<Hub['repos']>();
    show(createFakeHub({ bySlug, repos }), { q: 'acme/base' });
    await waitFor(() => expect(cards()).toEqual([base.repoId]));
    expect(repos).not.toHaveBeenCalled();
    cleanup();
    show(createFakeHub({ bySlug, repos }), { q: 'nobody/none' });
    expect(await screen.findByText('No repository is registered under the slug "nobody/none".')).toBeTruthy();
  });

  it('keeps the search and filters in the hash route', async () => {
    show(createFakeHub({ repos: async () => page(all) }), { relation: 'BASE' });
    await waitFor(() => expect(cards()).toEqual([base.repoId, empty.repoId]));
    fireEvent.change(screen.getByLabelText('Slug'), { target: { value: ' acme/base ' } });
    fireEvent.change(screen.getByLabelText('Format'), { target: { value: 'safetensors' } });
    fireEvent.change(screen.getByLabelText('Quantization'), { target: { value: 'Q4' } });
    fireEvent.change(screen.getByLabelText('Max VRAM (GB)'), { target: { value: '12.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(window.location.hash).toBe('#/?q=acme%2Fbase&relation=BASE&format=safetensors&quant=Q4&vram=12.5');
    fireEvent.change(screen.getByLabelText('Max VRAM (GB)'), { target: { value: '-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(within(screen.getByRole('search')).getByRole('alert').textContent).toContain('nonnegative');
  });

  it('looks up a repoId or a commitHash directly', async () => {
    const repo = vi.fn<Hub['repo']>(async (repoId: Hex) => repoId === base.repoId
      ? { ok: true, data: base }
      : { ok: false, error: { code: 'NOT_FOUND', message: 'Repository not found' } });
    const byCommit = vi.fn<Hub['byCommit']>(async (hash: Hex) => hash === base.head!.commitHash
      ? { ok: true, data: { repoId: base.repoId, slug: base.slug, repo: base.repo, commit: base.head!, manifest: base.manifest! } }
      : { ok: false, error: { code: 'NOT_FOUND', message: 'Commit not found' } });
    show(createFakeHub({ repos: async () => page([]), repo, byCommit }));
    const input = screen.getByLabelText('repoId or commitHash');
    const open = screen.getByRole('button', { name: 'Open' });

    fireEvent.change(input, { target: { value: 'acme/base' } });
    fireEvent.click(open);
    expect((await screen.findByRole('alert')).textContent).toContain('64 hexadecimal');

    fireEvent.change(input, { target: { value: base.repoId } });
    fireEvent.click(open);
    await waitFor(() => expect(window.location.hash).toBe(`#/model/${base.repoId}`));

    fireEvent.change(input, { target: { value: base.head!.commitHash } });
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    await waitFor(() => expect(window.location.hash).toBe(`#/commit/${base.head!.commitHash}`));

    fireEvent.change(input, { target: { value: id(999) } });
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect((await screen.findByRole('alert')).textContent).toBe('No repository or commit has that identifier.');
  });
});
