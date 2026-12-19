import { createPublicClient, custom, decodeFunctionData, encodeFunctionResult, type Hex } from 'viem';
import { sepolia } from 'viem/chains';
import { describe, expect, it } from 'vitest';
import pinnedAbi from './abi.json';
import { reputationAbi } from './abi';
import {
  createReputationReader,
  formatBenchmarkValue,
  groupByRegistry,
  type Attestation,
  type Benchmark,
} from './index';

const address = '0x0000000000000000000000000000000000000001' as const;
const otherAddress = '0x0000000000000000000000000000000000000002' as const;
const commitHash = `0x${'11'.repeat(32)}` as Hex;
const hash = `0x${'22'.repeat(32)}` as Hex;

const attestation: Attestation = {
  identityRegistry: address,
  agentId: 7n,
  attester: otherAddress,
  commitHash,
  schema: hash,
  claimHash: hash,
  timestamp: 99n,
  claimURI: 'ipfs://claim',
};

const benchmark: Benchmark = {
  identityRegistry: address,
  reputationRegistry: otherAddress,
  agentId: 7n,
  subjectAgentId: 8n,
  attester: otherAddress,
  commitHash,
  value: -12345n,
  valueDecimals: 3,
  feedbackIndex: 4n,
  timestamp: 100n,
  resultHash: hash,
  benchmarkTag: 'accuracy',
  resultURI: 'https://example.test/result',
};

function mockedClient() {
  const methods: string[] = [];
  const transport = custom({
    request: async ({ method, params }) => {
      methods.push(method);
      if (method !== 'eth_call') throw new Error(`unexpected RPC method ${method}`);
      const request = params?.[0] as { data: Hex };
      const decoded = decodeFunctionData({ abi: reputationAbi, data: request.data });
      switch (decoded.functionName) {
        case 'attestationCountOf':
          return encodeFunctionResult({ abi: reputationAbi, functionName: decoded.functionName, result: 2n });
        case 'attestationIdAt':
          if (decoded.args[1] === 1n) throw new Error('IndexOutOfBounds');
          return encodeFunctionResult({ abi: reputationAbi, functionName: decoded.functionName, result: 10n });
        case 'getAttestation':
          return encodeFunctionResult({ abi: reputationAbi, functionName: decoded.functionName, result: attestation });
        case 'benchmarkCountOf':
          return encodeFunctionResult({ abi: reputationAbi, functionName: decoded.functionName, result: 1n });
        case 'benchmarkIdAt':
          return encodeFunctionResult({ abi: reputationAbi, functionName: decoded.functionName, result: 20n });
        case 'getBenchmark':
          return encodeFunctionResult({ abi: reputationAbi, functionName: decoded.functionName, result: benchmark });
        default:
          throw new Error(`unmocked function ${decoded.functionName}`);
      }
    },
  });
  return { client: createPublicClient({ chain: sepolia, transport }), methods };
}

describe('AgentReputationAdapter ABI and reader', () => {
  it('keeps abi.json equal to the view/pure/error TypeScript ABI', () => {
    expect(reputationAbi).toEqual(pinnedAbi);
    expect(reputationAbi.every((item) => item.type === 'error' || item.stateMutability === 'view' || item.stateMutability === 'pure')).toBe(true);
  });

  it('decodes all six reader function results through a mocked eth_call transport', async () => {
    const mocked = mockedClient();
    const reader = createReputationReader({ client: mocked.client, address });
    expect(await reader.attestationCountOf(commitHash)).toBe(2n);
    expect(await reader.attestationIdAt(commitHash, 0n)).toBe(10n);
    expect(await reader.getAttestation(10n)).toEqual(attestation);
    expect(await reader.benchmarkCountOf(commitHash)).toBe(1n);
    expect(await reader.benchmarkIdAt(commitHash, 0n)).toBe(20n);
    expect(await reader.getBenchmark(20n)).toEqual(benchmark);
    expect(mocked.methods.every((method) => method === 'eth_call')).toBe(true);
    expect(mocked.methods).not.toContain('eth_getLogs');
  });

  it('returns zero-count pages and retains records after a failed index', async () => {
    const mocked = mockedClient();
    const reader = createReputationReader({ client: mocked.client, address });
    expect(await reader.benchmarksOf(commitHash, { offset: 4, limit: 3 })).toEqual({ total: 1n, items: [], failed: [] });
    const page = await reader.attestationsOf(commitHash, { offset: 0, limit: 2 });
    expect(page.total).toBe(2n);
    expect(page.items).toEqual([attestation]);
    expect(page.failed).toEqual([1]);
  });

  it('groups by lowercased registry in first-seen order', () => {
    const records = [
      { identityRegistry: '0xAbC' },
      { identityRegistry: '0xdef' },
      { identityRegistry: '0xabc', n: 3 },
    ];
    const groups = groupByRegistry(records);
    expect([...groups.keys()]).toEqual(['0xabc', '0xdef']);
    expect(groups.get('0xabc')).toHaveLength(2);
  });

  it('formats signed benchmark values exactly, including zero decimals', () => {
    expect(formatBenchmarkValue(-12345n, 3)).toBe('-12.345');
    expect(formatBenchmarkValue(0n, 0)).toBe('0');
    expect(formatBenchmarkValue(12n, 4)).toBe('0.0012');
    expect(formatBenchmarkValue(-1n, 2)).toBe('-0.01');
  });
});
