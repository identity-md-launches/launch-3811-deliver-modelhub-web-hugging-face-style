import {
  BaseError, ContractFunctionRevertedError, zeroHash,
  type Address, type Hex, type PublicClient,
} from 'viem';
import { registryAbi } from './abi';

export { registryAbi };

/** ModelRelation labels indexed by their on-chain ordinal. */
export const RELATIONS = ['BASE', 'FINETUNE', 'QUANTIZED', 'ADAPTER', 'MERGE'] as const;

/** Render a relation without assigning meaning to future ordinals. */
export function relationLabel(ordinal: number): typeof RELATIONS[number] | 'unknown' {
  return RELATIONS[ordinal] ?? 'unknown';
}

const PAGE = 100n;

function pageSize(limit: bigint) {
  if (limit < 0n) throw new RangeError('Negative page size');
  return limit > PAGE ? PAGE : limit;
}

async function nullable<T>(request: Promise<T>): Promise<T | null> {
  try {
    return await request;
  } catch (error) {
    if (error instanceof BaseError) {
      const revert = error.walk(e => e instanceof ContractFunctionRevertedError);
      if (revert instanceof ContractFunctionRevertedError) {
        const name = revert.data?.errorName;
        if (name === 'RepoNotFound' || name === 'CommitNotFound') return null;
      }
    }
    throw error;
  }
}

function collect(page: (offset: bigint) => Promise<readonly Hex[]>): Promise<Hex[]>;
function collect(page: (offset: bigint) => Promise<readonly Hex[] | null>): Promise<Hex[] | null>;
async function collect(page: (offset: bigint) => Promise<readonly Hex[] | null>) {
  const values: Hex[] = [];
  for (let offset = 0n; ; offset += PAGE) {
    const next = await page(offset);
    if (!next) return null;
    values.push(...next);
    if (next.length < Number(PAGE)) return values;
  }
}

function visit(seen: Set<string>, hash: Hex) {
  const key = hash.toLowerCase();
  if (seen.has(key)) throw new Error('Registry cycle detected');
  seen.add(key);
}

/**
 * Bind reads to the supplied registry and viem client. IDs and hashes are bytes32.
 * Missing records return null. Other RPC and decoding errors propagate.
 * Page offsets are zero-based and limits are clamped to 100.
 */
export function createRegistryReader({ client, address }: {
  client: Pick<PublicClient, 'readContract'>;
  address: Address;
}) {
  const contract = { address, abi: registryAbi };
  const repoIdsPage = (offset: bigint, limit: bigint) =>
    client.readContract({ ...contract, functionName: 'repoIdsPage', args: [offset, pageSize(limit)] });
  const commitHashesPage = (id: Hex, offset: bigint, limit: bigint) =>
    nullable(client.readContract({ ...contract, functionName: 'commitHashesPage', args: [id, offset, pageSize(limit)] }));
  const derivativesPage = (id: Hex, offset: bigint, limit: bigint) =>
    nullable(client.readContract({ ...contract, functionName: 'derivativesPage', args: [id, offset, pageSize(limit)] }));
  const getRepo = (id: Hex) =>
    nullable(client.readContract({ ...contract, functionName: 'getRepo', args: [id] }));
  const getCommit = (hash: Hex) =>
    nullable(client.readContract({ ...contract, functionName: 'getCommit', args: [hash] }));
  const repoIdOf = (slug: string) =>
    nullable(client.readContract({ ...contract, functionName: 'repoIdOf', args: [slug] }));

  return {
    repoCount: () => client.readContract({ ...contract, functionName: 'repoCount' }),
    repoIdsPage, commitHashesPage, derivativesPage,
    allRepoIds: () => collect(offset => repoIdsPage(offset, PAGE)),
    allCommitHashes: (id: Hex) => collect(offset => commitHashesPage(id, offset, PAGE)),
    allDerivatives: (id: Hex) => collect(offset => derivativesPage(id, offset, PAGE)),
    getRepo, getCommit, repoIdOf,
    slugOf: (id: Hex) => nullable(client.readContract({ ...contract, functionName: 'slugOf', args: [id] })),
    /** Zero means either unknown or no commits. */
    headOf: async (id: Hex) =>
      (await nullable(client.readContract({ ...contract, functionName: 'headOf', args: [id] }))) ?? zeroHash,

    /** Resolve the slug and confirm the repo exists. */
    async findBySlug(slug: string) {
      const repoId = await repoIdOf(slug);
      if (!repoId) return null;
      const repo = await getRepo(repoId);
      return repo && { repoId, repo };
    },

    /** Resolve a commit together with its current repo. */
    async findByCommit(hash: Hex) {
      const commit = await getCommit(hash);
      if (!commit) return null;
      const repo = await getRepo(commit.repoId);
      return repo && { repoId: commit.repoId, repo, commit };
    },

    /** Newest first, including the starting commit. Cycles throw. */
    async history(commitHash: Hex, max: number) {
      if (!Number.isSafeInteger(max) || max < 0) throw new RangeError('Invalid history limit');
      const seen = new Set<string>();
      const commits: NonNullable<Awaited<ReturnType<typeof getCommit>>>[] = [];
      while (commitHash !== zeroHash && commits.length < max) {
        visit(seen, commitHash);
        const commit = await getCommit(commitHash);
        if (!commit) return null;
        commits.push(commit);
        commitHash = commit.parentHash;
      }
      return commits;
    },

    /** Nearest parent first, excluding the starting repo. Cycles and depth over 100 throw. */
    async ancestors(repoId: Hex) {
      const seen = new Set<string>();
      const parents: { repoId: Hex; repo: NonNullable<Awaited<ReturnType<typeof getRepo>>> }[] = [];
      visit(seen, repoId);
      const start = await getRepo(repoId);
      if (!start) return null;
      let id = start.baseRepoId;
      while (id !== zeroHash) {
        visit(seen, id);
        if (parents.length >= 100) throw new RangeError('Registry ancestry exceeds 100');
        const repo = await getRepo(id);
        if (!repo) return null;
        parents.push({ repoId: id, repo });
        id = repo.baseRepoId;
      }
      return parents;
    },
  };
}
