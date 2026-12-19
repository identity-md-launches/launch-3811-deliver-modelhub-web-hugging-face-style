import { afterEach, expect, it } from 'vitest';
import {
  createPublicClient, custom, decodeFunctionData, decodeFunctionResult,
  encodeErrorResult, encodeFunctionResult, toHex, zeroHash, type Abi, type Hex,
} from 'viem';
import { sepolia } from 'viem/chains';
import full from './abi.json';
import { createRegistryReader, registryAbi, RELATIONS, relationLabel } from './index';

const address = '0x733e096be00cd6c20ef0ee06258f4bf48ff3324b';
const hash = (n: number) => toHex(n, { size: 32 });
const id = hash(1);
const head = hash(2);
const wide = 2n ** 60n + 1n;
const repo = {
  owner: toHex(1, { size: 20 }), pendingOwner: toHex(2, { size: 20 }),
  maintainer: toHex(3, { size: 20 }), roleEpoch: wide, createdAt: wide + 1n,
  commitCount: wide + 2n, relation: 2, baseRepoId: zeroHash, headCommitHash: head,
};
const commit = {
  commitHash: head, parentHash: zeroHash, repoId: id, index: wide,
  timestamp: wide + 1n, author: repo.owner, manifestCID: 'cid', changelogURI: 'uri',
};
const abi: Abi = registryAbi;
const results = {
  DOMAIN_SEPARATOR: id, MAX_PAGE_SIZE: 100n, commitCount: wide, commitExists: true,
  commitHashAt: head, commitHashesPage: [head], computeCommitHash: head,
  derivativeAt: id, derivativeCount: wide, derivativesPage: [id],
  eip712Domain: ['0x0f', 'Registry', '1', 11155111n, repo.owner, id, []],
  getCommit: commit, getRepo: repo, hashPushCommit: head, headOf: head,
  isRepoWriter: true, nonces: wide, repoCount: wide, repoExists: true,
  repoIdAt: id, repoIdOf: id, repoIdsPage: [id], repoOfCommit: id, roleEpoch: wide, slugOf: 'model',
} satisfies Record<Extract<typeof registryAbi[number], { type: 'function' }>['name'], unknown>;

it('matches the complete read and error subset in original order', () => {
  expect(registryAbi).toEqual(full.filter(entry => entry.type === 'error' ||
    ['view', 'pure'].includes(entry.stateMutability ?? '')));
});

it.each(Object.entries(results))('decodes %s', (functionName, result) => {
  const data = encodeFunctionResult({ abi, functionName, result });
  expect(decodeFunctionResult({ abi, functionName, data })).toEqual(result);
});

const methods: string[] = [];
afterEach(() => {
  expect(methods).not.toContain('eth_getLogs');
  expect(methods.every(method => method === 'eth_call')).toBe(true);
  methods.length = 0;
});

function mock(answer: (name: keyof typeof results, args: readonly unknown[]) => unknown = name => results[name]) {
  const client = createPublicClient({
    chain: sepolia,
    transport: custom({
      async request({ method, params }: { method: string; params: [{ data: Hex; to: Hex }] }) {
        methods.push(method);
        expect(method).toBe('eth_call');
        expect(params[0].to.toLowerCase()).toBe(address);
        const { functionName, args } = decodeFunctionData({ abi: registryAbi, data: params[0].data });
        const result = answer(functionName, args ?? []);
        return encodeFunctionResult({ abi, functionName, result });
      },
    }, { retryCount: 0 }),
  });
  return createRegistryReader({ client, address });
}

it('reads all contract methods exposed by the reader', async () => {
  const reader = mock();
  expect(await reader.repoCount()).toBe(wide);
  expect(await reader.repoIdsPage(0n, 1n)).toEqual([id]);
  expect(await reader.commitHashesPage(id, 0n, 1n)).toEqual([head]);
  expect(await reader.derivativesPage(id, 0n, 1n)).toEqual([id]);
  expect(await reader.slugOf(id)).toBe('model');
  expect(await reader.headOf(id)).toBe(head);
  expect(await reader.findBySlug('model')).toEqual({ repoId: id, repo });
  expect(await reader.findByCommit(head)).toEqual({ repoId: id, repo, commit });
});

it('caps pages and stops at short or empty pages for every collection', async () => {
  const ids = Array.from({ length: 250 }, (_, i) => hash(i + 1));
  const offsets: unknown[] = [];
  const reader = mock((name, args) => {
    const [offset, limit] = args.slice(-2);
    offsets.push(offset);
    expect(limit).toBe(100n);
    if (name !== 'repoIdsPage') expect(args[0]).toBe(id);
    return ids.slice(Number(offset), Math.min(Number(offset) + 100, name === 'derivativesPage' ? 200 : 250));
  });
  expect(await reader.repoIdsPage(200n, 500n)).toEqual(ids.slice(200));
  expect(await reader.allRepoIds()).toEqual(ids);
  expect(await reader.allCommitHashes(id)).toEqual(ids);
  expect(await reader.allDerivatives(id)).toEqual(ids.slice(0, 200));
  expect(offsets).toEqual([200n, 0n, 100n, 200n, 0n, 100n, 200n, 0n, 100n, 200n]);
});

function revert(errorName: 'RepoNotFound' | 'CommitNotFound' | 'BaseRepoNotFound'): never {
  throw Object.assign(new Error('execution reverted'), {
    code: 3, data: encodeErrorResult({ abi: registryAbi, errorName, args: [id] }),
  });
}

it('maps RepoNotFound to null and preserves the ambiguous zero head', async () => {
  const reader = mock(name => name === 'repoIdOf' ? id : name === 'headOf' ? zeroHash : revert('RepoNotFound'));
  expect(await reader.findBySlug('missing')).toBeNull();
  expect(await reader.slugOf(id)).toBeNull();
  expect(await reader.allCommitHashes(id)).toBeNull();
  expect(await reader.headOf(id)).toBe(zeroHash);
});

it('maps CommitNotFound to null', async () => {
  const reader = mock(() => revert('CommitNotFound'));
  expect(await reader.findByCommit(head)).toBeNull();
  expect(await reader.history(head, 3)).toBeNull();
});

it('propagates other custom errors', async () => {
  await expect(mock(() => revert('BaseRepoNotFound')).getRepo(id)).rejects.toThrow('BaseRepoNotFound');
});

it('walks linked records to zero and respects history limits', async () => {
  const latest = { ...commit, parentHash: id };
  const initial = { ...commit, commitHash: id };
  const reader = mock((name, [key]) => name === 'getCommit'
    ? key === head ? latest : initial
    : key === head ? { ...repo, baseRepoId: id } : repo);
  expect(await reader.history(head, 3)).toEqual([latest, initial]);
  expect(await reader.history(head, 1)).toEqual([latest]);
  expect(await reader.history(head, 0)).toEqual([]);
  expect(await reader.ancestors(head)).toEqual([{ repoId: id, repo }]);
});

it('rejects cycles and unsafe bounds', async () => {
  const reader = mock(name => name === 'getRepo'
    ? { ...repo, baseRepoId: id } : { ...commit, parentHash: head });
  await expect(reader.ancestors(id)).rejects.toThrow(/cycle/);
  await expect(reader.history(head, 3)).rejects.toThrow(/cycle/);
  await expect(reader.history(head, Infinity)).rejects.toThrow(RangeError);
});

it('bounds even acyclic ancestry', async () => {
  let n = 1;
  await expect(mock(() => ({ ...repo, baseRepoId: hash(++n) })).ancestors(id)).rejects.toThrow(/exceeds/);
  expect(n).toBe(102);
});

it('labels only known relation ordinals', () => {
  expect(RELATIONS).toEqual(['BASE', 'FINETUNE', 'QUANTIZED', 'ADAPTER', 'MERGE']);
  expect([0, 1, 2, 3, 4].map(relationLabel)).toEqual(RELATIONS);
  expect(relationLabel(255)).toBe('unknown');
});
