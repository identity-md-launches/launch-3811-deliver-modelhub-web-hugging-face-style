import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { toHex, zeroHash } from 'viem';
import { HubProvider, type ContentSuccess, type Hub, type RepoRow } from '../../data';
import { createFakeHub } from '../../data/testing';
import { parseImmutableId, sha256HexOfText } from '../../manifest';
import { MAX_BROWSER_HASH_BYTES } from '../../files';
import FilesView from './index';
import '../../../test/patience';

afterEach(cleanup);

const repoId = toHex(1, { size: 32 });
const commitHash = toHex(2, { size: 32 });
const owner = toHex(3, { size: 20 });
const head = {
  repoId, commitHash, parentHash: zeroHash, author: owner, index: 0n, timestamp: 9n,
  manifestCID: 'ar://' + 'c'.repeat(43), changelogURI: '',
};
const file = { sizeBytes: 3, sha256: sha256HexOfText('abc') };
const shard = {
  ...file, index: 0, path: 'model.bin', sources: [
    { type: 'https', ref: 'https://example.test/model' },
    { type: 'custom', ref: 'https://example.test/mirror' },
    { type: 'https', ref: 'javascript:alert(1)' },
  ],
};
const build = {
  ...file, id: 'small', format: 'gguf', quantization: 'Q4', shards: [shard],
  bittorrent: { infoHash: 'a'.repeat(40), infoHashV2: 'b'.repeat(64) },
};
const content: ContentSuccess = {
  ok: true, verification: 'verified', retrieval: 'gateway',
  identifier: parseImmutableId(head.manifestCID), readme: { status: 'absent' },
  manifest: {
    schema: 'modelhub.manifest/1', name: 'demo', links: [], license: 'mit',
    hardware: { minRamGb: null, minVramGb: null, notes: '', accelerators: [] },
    builds: [build, {
      id: 'large', format: 'raw', sha256: file.sha256, sizeBytes: MAX_BROWSER_HASH_BYTES,
      shards: [{ ...shard, path: 'large.bin', sizeBytes: MAX_BROWSER_HASH_BYTES, sources: [] }],
    }],
  },
};
const row: RepoRow = {
  repoId, slug: 'demo', head, manifest: content,
  repo: {
    owner, pendingOwner: owner, maintainer: owner, roleEpoch: 1n, createdAt: 1n,
    relation: 0, baseRepoId: zeroHash, headCommitHash: commitHash, commitCount: 1n,
  },
};

function mount(overrides: Partial<Hub> = {}, commit?: typeof commitHash) {
  const hub = createFakeHub({ repo: async () => ({ ok: true, data: row }), ...overrides });
  return render(<HubProvider hub={hub}><FilesView repoId={repoId} commit={commit} /></HubProvider>);
}

it('loads the head and reports an empty repository', async () => {
  const repo = vi.fn().mockResolvedValue({ ok: true, data: { ...row, head: null, manifest: null } });
  mount({ repo });
  expect(screen.getByText('Loading files…')).toBeTruthy();
  expect(await screen.findByText(/no commits/i)).toBeTruthy();
  expect(repo).toHaveBeenCalledWith(repoId);
  expect(screen.queryByRole('tab')).toBeNull();
});

it('handles an empty build list', async () => {
  const manifest = { ...content, manifest: { ...content.manifest, builds: [] } };
  mount({ repo: async () => ({ ok: true, data: { ...row, manifest } }) });
  expect(await screen.findByText(/no builds/i)).toBeTruthy();
});

it('retains commit details on partial failure and retries without exposing unverified files', async () => {
  const repo = vi.fn().mockResolvedValueOnce({ ok: true, data: {
    ...row, manifest: { ok: false, code: 'INVALID_MANIFEST', message: 'Bad schema' },
  } }).mockResolvedValueOnce({ ok: true, data: row });
  mount({ repo });
  expect((await screen.findByRole('alert')).textContent).toContain('Bad schema');
  expect(screen.getByText('Commit')).toBeTruthy();
  expect(screen.queryByRole('link')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /retry/i }));
  expect(await screen.findByRole('tablist')).toBeTruthy();
});

it('retries a failed pinned commit without falling back to head', async () => {
  const repo = vi.fn();
  const byCommit = vi.fn().mockResolvedValueOnce({ ok: false, error: { code: 'READ_FAILED', message: 'Offline' } })
    .mockResolvedValueOnce({ ok: true, data: { ...row, commit: head } });
  mount({ repo, byCommit }, commitHash);
  expect((await screen.findByRole('alert')).textContent).toContain('Offline');
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByRole('tablist')).toBeTruthy();
  expect(byCommit).toHaveBeenCalledWith(commitHash);
  expect(repo).not.toHaveBeenCalled();
});

it('rejects a commit belonging to a different repo', async () => {
  const other = toHex(4, { size: 32 });
  mount({ byCommit: async () => ({ ok: true, data: {
    ...row, repoId: other, commit: { ...head, repoId: other }, manifest: content,
  } }) }, commitHash);
  expect((await screen.findByRole('alert')).textContent).toContain('does not match');
  expect(screen.queryByRole('tab')).toBeNull();
});

it('renders both magnets, safe mirrors, size and digest controls for the selected build', async () => {
  mount();
  const panel = within(await screen.findByRole('tabpanel'));
  expect(screen.getAllByRole('tab')).toHaveLength(2);
  expect(panel.getAllByText('3 B')).toHaveLength(2);
  expect(panel.getAllByText(file.sha256)).toHaveLength(2);
  fireEvent.click(panel.getByRole('button', { name: 'Copy model.bin SHA-256' }));
  expect((await panel.findByRole('textbox') as HTMLTextAreaElement).value).toBe(file.sha256);
  expect(panel.getByText('Magnet v1').getAttribute('href')).toContain('urn:btih:' + build.bittorrent.infoHash);
  expect(panel.getByText('Magnet v2').getAttribute('href')).toContain('urn:btmh:1220' + build.bittorrent.infoHashV2);
  expect(panel.getByText(/unverified mirror/)).toBeTruthy();
  expect(panel.getByText(shard.sources[0].ref).closest('a')?.href).toBe(shard.sources[0].ref);
  for (const source of shard.sources.slice(1)) expect(panel.getByText(source.ref).closest('a')).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: 'large' }));
  const large = within(screen.getByRole('tabpanel'));
  expect(large.getByText(/no sources/i)).toBeTruthy();
  expect(large.queryByLabelText(/check local/i)).toBeNull();
  expect(large.getByText(/modelhub-cli manifest verify/)).toBeTruthy();
});

function stream(text: string) {
  return new ReadableStream({
    start(controller) {
      for (const letter of text) controller.enqueue(new TextEncoder().encode(letter));
      controller.close();
    },
  });
}

it('streams local bytes, checks digest and size, and never opens a file at the limit', async () => {
  mount();
  const input = await screen.findByLabelText(/check local file for model.bin/i);
  function select(size: number, open: () => ReadableStream) {
    fireEvent.change(input, { target: { files: [{ size, stream: open }] } });
  }
  select(3, () => stream('abc'));
  expect(await screen.findByText(/file size match\./)).toBeTruthy();
  select(3, () => stream('abd'));
  expect(await screen.findByText(/SHA-256 mismatch/)).toBeTruthy();
  select(4, () => stream('abc'));
  expect(await screen.findByText(/size mismatch/)).toBeTruthy();
  select(3, () => { throw new Error('read denied'); });
  expect(await screen.findByText(/could not read/i)).toBeTruthy();
  const cancel = vi.fn();
  select(3, () => new ReadableStream({ cancel }));
  const open = vi.fn();
  await act(async () => select(MAX_BROWSER_HASH_BYTES, open));
  expect(cancel).toHaveBeenCalledOnce();
  expect(open).not.toHaveBeenCalled();
  expect(screen.getByText(/must be under 2 GB/).textContent).toContain('modelhub-cli manifest verify');
});
