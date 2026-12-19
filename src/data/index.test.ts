// @vitest-environment node
import 'fake-indexeddb/auto';
import { blockLength, createWriter, headerLength, type Block } from '@ipld/car/buffer-writer';
import { CID } from 'multiformats/cid';
import { sha256 } from 'multiformats/hashes/sha2';
import {
  custom, decodeFunctionData, encodeErrorResult, encodeFunctionResult, toHex, zeroHash,
  type Abi, type Hex,
} from 'viem';
import { afterEach, expect, it, vi } from 'vitest';
import { openCache, type Cache } from '../cache';
import { registryAbi } from '../chain/registry';
import { reputationAbi } from '../chain/reputation';
import { securityStakingReadAbi } from '../chain/staking';
import { sha256HexOfText } from '../manifest';
import { resolveSettings } from '../settings';
import { createHub, type HubResult } from './index';

const hash = (n: number) => toHex(n, { size: 32 });
const address = (n: number) => toHex(n, { size: 20 });
const [id, parent, child, head, previous] = [1, 2, 3, 4, 5].map(hash);
const settings = resolveSettings({
  modelRegistryAddress: address(1), agentReputationAdapterAddress: address(2),
  securityStakingAddress: address(3), ipfsGatewayUrl: 'https://proof.test/ipfs/',
});
const abis: Record<string, Abi> = {
  [settings.modelRegistryAddress]: registryAbi,
  [settings.agentReputationAdapterAddress]: reputationAbi,
  [settings.securityStakingAddress]: securityStakingReadAbi,
};
const owner = address(4);
const repo = {
  owner, pendingOwner: address(5), maintainer: address(6), roleEpoch: 1n, createdAt: 2n,
  commitCount: 2n, relation: 1, baseRepoId: parent, headCommitHash: head,
};
const claim = { identityRegistry: owner, agentId: 7n, attester: address(6), commitHash: head, timestamp: 10n };
const file = { sizeBytes: 3, sha256: sha256HexOfText('abc') };
const manifest = {
  schema: 'modelhub.manifest/1', name: 'demo', license: 'mit', links: [],
  hardware: { minRamGb: null, minVramGb: null, accelerators: [], notes: '' },
  builds: [{ id: 'test', format: 'gguf', ...file,
    shards: [{ index: 0, path: 'test.gguf', ...file, sources: [] }] }],
};

const caches: Cache[] = [];
afterEach(() => {
  for (const cache of caches.splice(0)) cache.close();
  vi.useRealTimers();
});

function data<T>(result: HubResult<T>) {
  if (!result.ok) throw new Error(result.error.message);
  return result.data;
}

function missing(errorName: 'RepoNotFound' | 'CommitNotFound'): never {
  throw Object.assign(new Error('execution reverted'), {
    code: 3, data: encodeErrorResult({ abi: registryAbi, errorName, args: [id] }),
  });
}

async function setup() {
  const cache = await openCache({ name: 'hub-tests' });
  caches.push(cache);
  await cache.clear();
  const bytes = new TextEncoder().encode(JSON.stringify(manifest));
  const cid = CID.createV1(0x55, await sha256.digest(bytes)) as Block['cid'];
  const block = { cid, bytes };
  const header = { roots: [cid] };
  const writer = createWriter(new ArrayBuffer(headerLength(header) + blockLength(block)), header);
  writer.write(block);
  const body = new Uint8Array(writer.close());
  const fetch = vi.fn<typeof globalThis.fetch>(async () =>
    new Response(body.slice(), { headers: { 'Content-Type': 'application/vnd.ipld.car' } }));
  const commit = {
    commitHash: head, parentHash: previous, repoId: id, index: 1n, timestamp: 9n,
    author: owner, manifestCID: cid.toString(), changelogURI: '',
  };
  const answers: Record<string, (...args: unknown[]) => unknown> = {
    repoCount: () => 3n,
    repoIdsPage: () => [id, child],
    getRepo: key => key === id ? repo : {
      ...repo, baseRepoId: key === child ? id : zeroHash, commitCount: 0n, headCommitHash: zeroHash,
    },
    slugOf: key => key === id ? 'demo' : key === child ? 'child' : 'parent',
    repoIdOf: slug => slug === 'demo' ? id : zeroHash,
    headOf: key => key === id ? head : zeroHash,
    getCommit: key => key === head ? commit : { ...commit, commitHash: previous, index: 0n,
      parentHash: zeroHash, manifestCID: 'bad-cid' },
    derivativesPage: () => [child],
    commitHashesPage: (key, offset, limit) => (key === id ? [previous, head] : [])
      .slice(Number(offset), Number(offset) + Number(limit)),
    attestationCountOf: () => 1n,
    attestationIdAt: () => 10n,
    getAttestation: () => ({ ...claim, schema: id, claimHash: parent, claimURI: '' }),
    benchmarkCountOf: () => 2n,
    benchmarkIdAt: (_, index) => 20n + BigInt(String(index)),
    getBenchmark: key => ({
      ...claim, identityRegistry: key === 20n ? owner : address(7), reputationRegistry: address(8),
      subjectAgentId: 8n, value: -123n, valueDecimals: 2, feedbackIndex: 1n,
      resultHash: child, benchmarkTag: 'test', resultURI: '',
    }),
    owner: () => owner, treasury: () => address(6), disputeResolver: () => address(7),
    disputeThreshold: () => 12n, supportedStablecoinCount: () => 1n,
    supportedStablecoinAt: () => address(8), stablecoinDecimals: () => 6, isSupportedStablecoin: () => true,
  };
  const calls: [string, ...unknown[]][] = [];
  const net = { chainId: 11155111, requests: 0 };
  const transport = custom({
    async request({ method, params }) {
      if (method === 'eth_blockNumber') return toHex(99);
      if (method === 'eth_chainId') { net.requests += 1; return toHex(net.chainId); }
      if (method !== 'eth_call') throw new Error('Unexpected method ' + method);
      const { to, data } = params[0] as { to: Hex; data: Hex };
      const abi = abis[to.toLowerCase()];
      const { functionName, args = [] } = decodeFunctionData({ abi, data });
      calls.push([functionName, ...args]);
      const result = answers[functionName](...args);
      return encodeFunctionResult({ abi, functionName, result });
    },
  }, { retryCount: 0 });
  const options = { settings, cache, transport, fetch };
  return { hub: createHub(options), calls, fetch, answers, options, commit, net };
}

it('pages in order and keeps empty repositories distinct from verification failures', async () => {
  const { hub, calls, fetch } = await setup();
  const page = data(await hub.repos(1, 2n));
  expect(calls).toContainEqual(['repoIdsPage', 1n, 2n]);
  expect(page).toMatchObject({ total: 3n, rows: [
    { repoId: id, slug: 'demo', repo, head: { commitHash: head }, manifest: { ok: true, manifest } },
    { repoId: child, slug: 'child', head: null, manifest: null },
  ] });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(data(await hub.repos(3n, 100))).toEqual({ total: 3n, rows: [], failed: [] });
  expect(await hub.repos(-1, 1)).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
});

it('resolves the current head by slug and preserves the requested historical revision', async () => {
  const { hub, commit } = await setup();
  expect(data(await hub.bySlug('demo'))).toMatchObject({ repoId: id, repo, head: commit });
  expect(data(await hub.byCommit(previous))).toMatchObject({
    repoId: id, slug: 'demo', repo, commit: { commitHash: previous },
    manifest: { ok: false, code: 'INVALID_IDENTIFIER' },
  });
});

it('follows parent hashes newest first, and resolves both sides of lineage with owners', async () => {
  const { hub, calls } = await setup();
  await hub.repo(id);
  const history = data(await hub.history(id));
  expect(history.commits.map(c => [c.commitHash, c.parentHash])).toEqual([[head, previous], [previous, zeroHash]]);
  expect(history).toMatchObject({ total: 2n, next: null });
  expect(calls).toContainEqual(['commitHashesPage', id, 0n, 2n]);
  await hub.byCommit(previous);
  expect(calls.filter(([name]) => name === 'getCommit')).toEqual([['getCommit', head], ['getCommit', previous]]);
  expect(data(await hub.history(child))).toEqual({ total: 0n, commits: [], next: null });
  expect(data(await hub.lineage(id))).toMatchObject({
    ancestors: [{ repoId: parent, slug: 'parent', repo: { owner } }],
    derivatives: [{ repoId: child, slug: 'child', repo: { owner } }],
  });
});

it('handles missing records, unknown slugs and malformed identifiers as typed results', async () => {
  const { hub, answers } = await setup();
  answers.getRepo = () => missing('RepoNotFound');
  answers.getCommit = () => missing('CommitNotFound');
  for (const response of await Promise.all([
    hub.repo(id), hub.history(id), hub.lineage(id), hub.bySlug('missing'), hub.byCommit(head),
  ])) expect(response).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  expect(await hub.repo('0x12')).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
});

it('rejects mismatched revisions before caching or fetching and allows a retry', async () => {
  const { hub, answers, fetch, commit } = await setup();
  answers.getCommit = () => ({ ...commit, commitHash: previous });
  expect(await hub.byCommit(head)).toMatchObject({ ok: false, error: { code: 'READ_FAILED' } });
  expect(fetch).not.toHaveBeenCalled();
  answers.getCommit = () => commit;
  expect(data(await hub.byCommit(head)).commit).toEqual(commit);
});

it('does not attach another repository’s cached commit to a row or history', async () => {
  const { hub, answers, fetch } = await setup();
  await hub.byCommit(head);
  answers.headOf = () => head;
  const getRepo = answers.getRepo;
  answers.getRepo = key => key === child ? { ...(getRepo(key) as object), commitCount: 1n } : getRepo(key);
  answers.commitHashesPage = () => [head];
  for (const result of [await hub.repo(child), await hub.history(child)]) {
    expect(result).toMatchObject({ ok: false, error: { code: 'READ_FAILED' } });
  }
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('pages long histories newest first through commitHashesPage', async () => {
  const { hub, answers, calls, commit } = await setup();
  const hashes = Array.from({ length: 25 }, (_, i) => `0x${(0x1000 + i).toString(16).padStart(64, '0')}`);
  answers.getRepo = () => ({ ...repo, commitCount: 25n });
  answers.commitHashesPage = (_, offset, limit) => hashes.slice(Number(offset), Number(offset) + Number(limit));
  answers.getCommit = key => ({ ...commit, commitHash: key, index: BigInt(hashes.indexOf(key as string)) });
  const first = data(await hub.history(id));
  expect(first.commits.map(c => c.index)).toEqual(Array.from({ length: 20 }, (_, i) => BigInt(24 - i)));
  expect(first.next).toBe(20);
  expect(calls).toContainEqual(['commitHashesPage', id, 5n, 20n]);
  const second = data(await hub.history(id, first.next!));
  expect(second.commits.map(c => c.index)).toEqual([4n, 3n, 2n, 1n, 0n]);
  expect(second.next).toBeNull();
  expect(calls).toContainEqual(['commitHashesPage', id, 0n, 5n]);
});

it('keeps successful rows when one repository read fails', async () => {
  const { hub, answers } = await setup();
  const getRepo = answers.getRepo;
  answers.getRepo = key => { if (key === child) throw new Error('503'); return getRepo(key); };
  const page = data(await hub.repos(0, 2));
  expect(page.rows.map(r => r.repoId)).toEqual([id]);
  expect(page.failed).toEqual([child]);
  answers.getRepo = getRepo;
  expect(data(await hub.repo(child)).slug).toBe('child');
});

it('refuses reputation for a commit of another repository before any adapter read', async () => {
  const { hub, calls } = await setup();
  expect(await hub.reputation(head, child)).toMatchObject({ ok: false, error: { code: 'WRONG_REPO' } });
  expect(calls.filter(([name]) => /attestation|benchmark/i.test(String(name)))).toEqual([]);
  expect(data(await hub.reputation(head, id)).groups).not.toHaveLength(0);
});

it('reuses chain reads across hubs and requires a new gateway proof even with stored metadata', async () => {
  const { hub, calls, options, fetch, commit } = await setup();
  expect(data(await hub.repo(id)).manifest?.ok).toBe(true);
  const count = calls.length;
  const second = createHub(options);
  expect(data(await second.repo(id)).head).toEqual(commit);
  expect(calls).toHaveLength(count);
  expect(data(await second.manifest(commit.manifestCID))).toMatchObject({ verification: 'verified', manifest });
  fetch.mockRejectedValue(new Error('offline'));
  expect(await hub.manifest(commit.manifestCID)).toMatchObject({ ok: false, error: { code: 'HTTP_ERROR' } });
  expect(data(await hub.repo(id)).manifest).toMatchObject({ ok: false, code: 'HTTP_ERROR' });
  expect(fetch).toHaveBeenCalledTimes(5);
});

it('groups by identity registry, including benchmark-only groups, and reports failed indexes', async () => {
  const { hub, answers, calls } = await setup();
  answers.attestationCountOf = () => 2n;
  answers.attestationIdAt = (_, index) => {
    if (index === 1n) throw new Error('reverted');
    return 10n;
  };
  expect(data(await hub.reputation(head))).toMatchObject({
    groups: [
      { identityRegistry: owner, attestations: [claim], benchmarks: [{ value: -123n }] },
      { identityRegistry: address(7), attestations: [], benchmarks: [{ reputationRegistry: address(8) }] },
    ],
    failed: { attestations: [1], benchmarks: [] },
  });
  expect(calls).toContainEqual(['benchmarkIdAt', head, 1n]);
});

it('collects later pages and shares concurrent reputation reads', async () => {
  const { hub, answers, calls } = await setup();
  answers.attestationCountOf = () => 101n;
  answers.attestationIdAt = (_, index) => index;
  answers.getAttestation = key => ({ ...claim, agentId: key, schema: id, claimHash: parent, claimURI: '' });
  answers.benchmarkCountOf = () => 0n;
  const results = await Promise.all([hub.reputation(head), hub.reputation(head)]);
  for (const result of results) {
    const items = data(result).groups[0].attestations;
    expect(items).toHaveLength(101);
    expect(items[100].agentId).toBe(100n);
  }
  expect(calls.filter(([name]) => name === 'getAttestation')).toHaveLength(101);
});

it('reads a block-consistent snapshot and refreshes expired reads without masking RPC failure', async () => {
  const { hub, answers, calls } = await setup();
  vi.useFakeTimers({ toFake: ['Date'] });
  const snapshot = data(await hub.staking());
  expect(snapshot).toMatchObject({
    owner, blockNumber: 99n, disputeThreshold: 12n, partial: false,
    tokens: [{ token: address(8), decimals: 6, supported: true }],
  });
  const count = calls.length;
  expect(data(await hub.staking())).toEqual(snapshot);
  expect(calls).toHaveLength(count);
  vi.setSystemTime(Date.now() + 13_000);
  answers.owner = () => { throw new Error('offline'); };
  expect(await hub.staking()).toMatchObject({ ok: false, error: { code: 'READ_FAILED' } });
  answers.owner = () => address(9);
  expect(data(await hub.staking()).owner).toBe(address(9));
});

it('withholds contract reads when the RPC reports another chain', async () => {
  const { hub, calls, net } = await setup();
  net.chainId = 1;
  const wrong = await hub.repos(0, 2);
  expect(wrong).toEqual({ ok: false, error: { code: 'WRONG_CHAIN',
    message: 'This RPC returned chain 1. Choose an Ethereum Sepolia RPC in Settings.' } });
  expect(await hub.network()).toMatchObject({ ok: false, error: { code: 'WRONG_CHAIN' } });
  expect(calls).toHaveLength(0);
  expect(net.requests).toBeGreaterThan(0);
  net.chainId = 11155111;
  expect(await hub.network()).toEqual({ ok: true, data: { chainId: 11155111 } });
  expect((await hub.repos(0, 2)).ok).toBe(true);
  expect(calls.length).toBeGreaterThan(0);
});
