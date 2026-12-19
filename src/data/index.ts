import { createPublicClient, http, zeroHash, type Address, type Hex, type Transport } from 'viem';
import { cached, chainKey, type Cache } from '../cache';
import { createRegistryReader } from '../chain/registry';
import {
  createReputationReader, groupByRegistry, type Attestation, type Benchmark,
  type ReputationPage, type ReputationPageRequest,
} from '../chain/reputation';
import { createStakingReader, type StakingSnapshot } from '../chain/staking';
import { createContentLoader, type ContentError, type ContentResult, type ContentSuccess } from '../content';
import type { Settings } from '../settings';

export { HubProvider, useHub, useLoad, type LoadState } from './hooks';
export type { ContentResult, ContentSuccess, StakingSnapshot };

type Registry = ReturnType<typeof createRegistryReader>;
export type Repo = NonNullable<Awaited<ReturnType<Registry['getRepo']>>>;
export type Commit = NonNullable<Awaited<ReturnType<Registry['getCommit']>>>;

export type HubError = ContentError | {
  code: 'NOT_FOUND' | 'INVALID_INPUT' | 'READ_FAILED' | 'WRONG_CHAIN' | 'WRONG_REPO';
  message: string;
};
export type HubResult<T> = { ok: true; data: T } | { ok: false; error: HubError };

export interface RepoRef {
  repoId: Hex;
  slug: string;
  repo: Repo;
}

export interface RepoRow extends RepoRef {
  head: Commit | null;
  /** Null only for an empty repository. A failed verification stays on its row. */
  manifest: ContentResult | null;
}

export interface CommitRow extends RepoRef {
  /** The requested revision, even if the repository now has a different head. */
  commit: Commit;
  manifest: ContentResult;
}

export interface RepoPage {
  total: bigint;
  rows: RepoRow[];
  /** Registry IDs on this page whose reads failed, in registry order. Retry each with `repo(id)`. */
  failed: Hex[];
}

/** One page of commit history, newest first, read through commitHashesPage. */
export interface HistoryPage {
  /** Commit count reported by getRepo. */
  total: bigint;
  commits: Commit[];
  /** Pass as `loaded` to read the next older page; null when the oldest commit is included. */
  next: number | null;
}

/** Commits per history page. */
export const HISTORY_PAGE_SIZE = 20;

export interface Lineage {
  ancestors: RepoRef[];
  derivatives: RepoRef[];
}

export interface ReputationGroup {
  identityRegistry: Address;
  attestations: Attestation[];
  benchmarks: Benchmark[];
}

export interface Reputation {
  groups: ReputationGroup[];
  /** Zero-based indexes in each on-chain list that could not be read. */
  failed: { attestations: number[]; benchmarks: number[] };
}

type Read<T> = Promise<HubResult<T>>;
export interface Hub {
  /** Zero-based. As in the registry, a single page contains at most 100 rows. */
  repos(offset: number | bigint, limit: number | bigint): Read<RepoPage>;
  repo(repoId: Hex): Read<RepoRow>;
  bySlug(slug: string): Read<RepoRow>;
  byCommit(hash: Hex): Read<CommitRow>;
  /** Newest first. `loaded` is the number of newest commits already shown (default 0). */
  history(repoId: Hex, loaded?: number): Read<HistoryPage>;
  lineage(repoId: Hex): Read<Lineage>;
  manifest(manifestCID: string): Read<ContentSuccess>;
  /**
   * Claims for one commit. With `repoId`, the commit is first resolved through the registry and
   * refused with WRONG_REPO, before any adapter read, unless it belongs to that repository.
   */
  reputation(commitHash: Hex, repoId?: Hex): Read<Reputation>;
  staking(): Read<StakingSnapshot>;
  /** eth_chainId of the configured RPC. Fails with WRONG_CHAIN unless it is the configured chain. */
  network(): Read<{ chainId: number }>;
  /** The effective gateways this hub verifies content through. Views build source links from them. */
  readonly gateways: { readonly ipfsGatewayUrl: string; readonly arweaveGatewayUrl: string };
}

export interface HubOptions {
  settings: Settings;
  cache: Cache;
  transport?: Transport;
  fetch?: typeof globalThis.fetch;
}

class ReadError extends Error {
  constructor(readonly code: 'NOT_FOUND' | 'INVALID_INPUT' | 'WRONG_CHAIN' | 'WRONG_REPO', message: string) {
    super(message);
  }
}

async function read<T>(load: () => Promise<T>): Read<T> {
  try {
    return { ok: true, data: await load() };
  } catch (error) {
    if (error instanceof ReadError) {
      return { ok: false, error: { code: error.code, message: error.message } };
    }
    return { ok: false, error: { code: 'READ_FAILED', message: 'Could not load hub data. Try again.' } };
  }
}

function required<T>(value: T | null, label: string): T {
  if (value === null) throw new ReadError('NOT_FOUND', label + ' not found');
  return value;
}

function bytes32(value: Hex): Hex {
  if (!/^0x[0-9a-fA-F]{64}$/.test(value)) throw new ReadError('INVALID_INPUT', 'Expected a bytes32 identifier');
  return value.toLowerCase() as Hex;
}

function pageNumber(value: number | bigint) {
  if ((typeof value === 'number' && !Number.isSafeInteger(value)) || value < 0 || value >= 2n ** 256n) {
    throw new ReadError('INVALID_INPUT', 'Invalid page offset or limit');
  }
  return BigInt(value);
}

// Bound concurrent gateway and RPC requests while retaining registry order.
async function mapRows<T, R>(items: readonly T[], load: (item: T) => Promise<R>): Promise<R[]> {
  const rows: R[] = [];
  for (let i = 0; i < items.length; i += 4) {
    rows.push(...await Promise.all(items.slice(i, i + 4).map(load)));
  }
  return rows;
}

// Like mapRows, but keeps successful rows when others fail.
async function settleRows<T, R>(items: readonly T[], load: (item: T) => Promise<R>) {
  const rows: R[] = [];
  const failed: T[] = [];
  for (let i = 0; i < items.length; i += 4) {
    const batch = items.slice(i, i + 4);
    const results = await Promise.allSettled(batch.map(load));
    results.forEach((result, j) => {
      if (result.status === 'fulfilled') rows.push(result.value);
      else failed.push(batch[j]);
    });
  }
  return { rows, failed };
}

async function records<T>(page: (request: ReputationPageRequest) => Promise<ReputationPage<T>>) {
  const items: T[] = [];
  const failed: number[] = [];
  const limit = 100;
  const first = await page({ offset: 0, limit });
  if (first.total > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('Unsafe record count');
  for (let offset = 0; offset < first.total; offset += limit) {
    const next = offset === 0 ? first : await page({ offset, limit: Math.min(limit, Number(first.total) - offset) });
    items.push(...next.items);
    failed.push(...next.failed);
  }
  return { items, failed };
}

export function createHub({ settings, cache, transport, fetch }: HubOptions): Hub {
  const client = createPublicClient({ chain: settings.chain, transport: transport ?? http(settings.rpcUrl) });
  const address = settings.modelRegistryAddress;
  const registry = createRegistryReader({ client, address });
  const adapter = createReputationReader({ client, address: settings.agentReputationAdapterAddress });
  const staking = createStakingReader({ client, address: settings.securityStakingAddress });
  const content = createContentLoader({ settings, cache, fetch });

  // Contract reads are withheld until the RPC reports the configured chain.
  // A failed or mismatched check is retried on the next read.
  let chainCheck: Promise<number> | undefined;
  function ensureChain(): Promise<number> {
    if (!chainCheck) {
      const check = (async () => {
        const id = await client.getChainId();
        if (id !== settings.chainId) {
          throw new ReadError('WRONG_CHAIN', `This RPC returned chain ${id}. Choose an Ethereum Sepolia RPC in Settings.`);
        }
        return id;
      })();
      chainCheck = check;
      check.catch(() => { if (chainCheck === check) chainCheck = undefined; });
    }
    return chainCheck;
  }

  // Revalidate mutable reads after one Sepolia slot. Never present stale fallback
  // values as current ownership, reputation or staking data.
  async function chain<T>(contract: Address, name: string, args: unknown[], load: () => Promise<T>,
    immutable = false): Promise<T> {
    await ensureChain();
    const key = chainKey({ chainId: settings.chainId, address: contract, functionName: 'hub.v1.' + name, args });
    const result = await cached(cache, key, { immutable, maxAgeMs: 12_000 }, load);
    if (!result.fresh) throw result.error;
    return result.value;
  }

  const getRepo = (id: Hex) => chain(address, 'getRepo', [id],
    async () => required(await registry.getRepo(id), 'Repository'));
  async function getCommit(hash: Hex, expectedRepo?: Hex): Promise<Commit> {
    // Check the key before persisting an immutable entry. Repository membership
    // is specific to the caller and must also be checked on cache hits.
    const commit = await chain(address, 'getCommit.v2', [hash], async () => {
      const value = required(await registry.getCommit(hash), 'Commit');
      if (value.commitHash !== hash) throw new Error('Unexpected commit hash');
      return value;
    }, true);
    if (expectedRepo !== undefined && commit.repoId !== expectedRepo) {
      throw new Error('Commit belongs to another repository');
    }
    return commit;
  }
  const getSlug = (id: Hex) => chain(address, 'slugOf', [id],
    async () => required(await registry.slugOf(id), 'Slug'));
  const headOf = (id: Hex) => chain(address, 'headOf', [id], () => registry.headOf(id));

  async function reference(repoId: Hex): Promise<RepoRef> {
    const [repo, slug] = await Promise.all([getRepo(repoId), getSlug(repoId)]);
    return { repoId, repo, slug };
  }

  async function row(repoId: Hex): Promise<RepoRow> {
    const ref = await reference(repoId);
    const hash = await headOf(repoId);
    const head = hash === zeroHash ? null : await getCommit(hash, repoId);
    return { ...ref, head, manifest: head && await content(head.manifestCID) };
  }

  return {
    repos: (offset, limit) => read(async () => {
      const start = pageNumber(offset);
      const size = pageNumber(limit);
      const total = await chain(address, 'repoCount', [], registry.repoCount);
      if (!size || start >= total) return { total, rows: [], failed: [] };
      const ids = await chain(address, 'repoIdsPage', [start, size], () => registry.repoIdsPage(start, size));
      return { total, ...await settleRows(ids, row) };
    }),
    repo: id => read(() => row(bytes32(id))),
    bySlug: slug => read(async () => {
      const id = await chain(address, 'repoIdOf', [slug], async () => {
        const found = await registry.repoIdOf(slug);
        return required(found === zeroHash ? null : found, 'Repository');
      });
      return row(id);
    }),
    byCommit: hash => read(async () => {
      const commit = await getCommit(bytes32(hash));
      const ref = await reference(commit.repoId);
      return { ...ref, commit, manifest: await content(commit.manifestCID) };
    }),
    history: (repoId, loaded = 0) => read(async () => {
      const id = bytes32(repoId);
      const skip = pageNumber(loaded);
      const { commitCount: total } = await getRepo(id);
      if (skip >= total) return { total, commits: [], next: null };
      // commitHashesPage lists commits oldest first; read the newest unread window.
      const end = total - skip;
      const size = BigInt(HISTORY_PAGE_SIZE);
      const start = end > size ? end - size : 0n;
      const hashes = await chain(address, 'commitHashesPage', [id, start, end - start], async () =>
        required(await registry.commitHashesPage(id, start, end - start), 'Repository'));
      // Commits are cached individually and must each belong to this repository.
      const commits = await mapRows([...hashes].reverse(), hash => getCommit(hash, id));
      return { total, commits, next: start > 0n ? Number(skip) + commits.length : null };
    }),
    lineage: repoId => read(async () => {
      const id = bytes32(repoId);
      const parents = await chain(address, 'ancestors', [id], async () =>
        required(await registry.ancestors(id), 'Repository'));
      const children = await chain(address, 'derivatives', [id], async () =>
        required(await registry.allDerivatives(id), 'Repository'));
      const ancestors = await mapRows(parents, async parent => ({ ...parent, slug: await getSlug(parent.repoId) }));
      return { ancestors, derivatives: await mapRows(children, reference) };
    }),
    async manifest(cid) {
      const result = await content(cid);
      return result.ok ? { ok: true, data: result } : { ok: false, error: result };
    },
    reputation: (commitHash, repoId) => read(async () => {
      const hash = bytes32(commitHash);
      if (repoId !== undefined) {
        const expected = bytes32(repoId);
        const commit = await getCommit(hash);
        if (commit.repoId.toLowerCase() !== expected) {
          throw new ReadError('WRONG_REPO', 'Commit belongs to another repository');
        }
      }
      return chain(settings.agentReputationAdapterAddress, 'reputation', [hash], async () => {
        const [a, b] = await Promise.all([
          records(page => adapter.attestationsOf(hash, page)),
          records(page => adapter.benchmarksOf(hash, page)),
        ]);
        const attestations = groupByRegistry(a.items);
        const benchmarks = groupByRegistry(b.items);
        const groups = Array.from(new Set([...attestations.keys(), ...benchmarks.keys()]), key => ({
          identityRegistry: key as Address,
          attestations: attestations.get(key) ?? [],
          benchmarks: benchmarks.get(key) ?? [],
        }));
        return { groups, failed: { attestations: a.failed, benchmarks: b.failed } };
      });
    }),
    staking: () => read(() => chain(staking.address, 'snapshot', [], () => staking.snapshot())),
    network: () => read(async () => ({ chainId: await ensureChain() })),
    gateways: { ipfsGatewayUrl: settings.ipfsGatewayUrl, arweaveGatewayUrl: settings.arweaveGatewayUrl },
  };
}
