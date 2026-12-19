import { describe, expect, it } from 'vitest';
import {
  createPublicClient,
  custom,
  decodeFunctionData,
  encodeFunctionResult,
  getAddress,
  numberToHex,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem';
import { sepolia } from 'viem/chains';
import { createStakingReader, FROZEN_NOTICE, type StakingClient } from './index.ts';
import { securityStakingReadAbi } from './abi.ts';

const STAKING: Address = '0xbdff2623234cc113f38011cffd5b0eb2c42a5ad5';
const OWNER = getAddress('0x00000000000000000000000000000000000000a1');
const TREASURY = getAddress('0x00000000000000000000000000000000000000b2');
const RESOLVER = getAddress('0x00000000000000000000000000000000000000c3');
const TOKENS = [
  getAddress('0x0000000000000000000000000000000000000d01'),
  getAddress('0x0000000000000000000000000000000000000d02'),
  getAddress('0x0000000000000000000000000000000000000d03'),
];

interface ChainState {
  resolver?: Address;
  tokens: Address[];
  failAt?: Set<number>;
  failDecimalsOf?: Set<Address>;
  failCount?: boolean;
  latest?: bigint;
}

interface Log {
  method: string;
  params: unknown;
}

const REVERT = Object.assign(new Error('execution reverted'), { code: 3, data: '0x' });

function mockTransport(state: ChainState) {
  const log: Log[] = [];
  const blocks: string[] = [];
  const request = async ({ method, params }: { method: string; params?: unknown }): Promise<unknown> => {
    log.push({ method, params });
    switch (method) {
      case 'eth_chainId':
        return numberToHex(sepolia.id);
      case 'eth_blockNumber':
        return numberToHex(state.latest ?? 1000n);
      case 'eth_call': {
        const [tx, block] = params as [{ to: Address; data: Hex }, string];
        expect(tx.to.toLowerCase()).toBe(STAKING);
        blocks.push(block);
        const { functionName, args } = decodeFunctionData({ abi: securityStakingReadAbi, data: tx.data });
        const enc = (result: unknown) => encodeFunctionResult({ abi: securityStakingReadAbi, functionName, result } as never);
        switch (functionName) {
          case 'owner':
            return enc(OWNER);
          case 'treasury':
            return enc(TREASURY);
          case 'disputeResolver':
            return enc(state.resolver ?? RESOLVER);
          case 'disputeThreshold':
            return enc(2n);
          case 'supportedStablecoinCount':
            if (state.failCount) throw REVERT;
            return enc(BigInt(state.tokens.length));
          case 'supportedStablecoinAt': {
            const i = Number((args as readonly [bigint])[0]);
            if (state.failAt?.has(i) || i >= state.tokens.length) throw REVERT;
            return enc(state.tokens[i]);
          }
          case 'stablecoinDecimals': {
            const t = getAddress((args as readonly [Address])[0]);
            if (state.failDecimalsOf?.has(t)) throw REVERT;
            return enc(6);
          }
          case 'isSupportedStablecoin':
            return enc(true);
        }
        throw new Error(`unexpected function ${functionName}`);
      }
      default:
        throw new Error(`unexpected method ${method}`);
    }
  };
  return { request, log, blocks };
}

function setup(state: ChainState) {
  const mock = mockTransport(state);
  const client = createPublicClient({ chain: sepolia, transport: custom({ request: mock.request }, { retryCount: 0 }) });
  const reader = createStakingReader({ client, address: STAKING });
  return { ...mock, reader };
}

function assertNoLogs(log: Log[]) {
  expect(log.some((l) => l.method === 'eth_getLogs' || l.method.startsWith('eth_newFilter'))).toBe(false);
  expect(log.some((l) => l.method.startsWith('eth_send') || l.method.startsWith('eth_sign') || l.method === 'eth_estimateGas')).toBe(false);
}

describe('FROZEN_NOTICE', () => {
  it('is the fixed policy string', () => {
    expect(FROZEN_NOTICE).toBe('Frozen (v1 held): REL-01, same-commit voting, SS-02, SS-06');
  });
});

describe('createStakingReader', () => {
  it('accepts a sepolia public client without casts', () => {
    const client = createPublicClient({ chain: sepolia, transport: custom({ request: async () => null }) });
    const typed: StakingClient = client;
    expect(createStakingReader({ client: typed, address: STAKING }).address).toBe(STAKING);
  });

  it('reads three tokens at the latest block, read once', async () => {
    const { reader, log, blocks } = setup({ tokens: TOKENS, latest: 4242n });
    const snap = await reader.snapshot();
    expect(snap).toEqual({
      blockNumber: 4242n,
      owner: OWNER,
      treasury: TREASURY,
      disputeResolver: RESOLVER,
      resolverSet: true,
      disputeThreshold: 2n,
      tokenCount: 3,
      tokens: TOKENS.map((token, index) => ({ index, token, decimals: 6, supported: true })),
      failedIndexes: [],
      partial: false,
    });
    expect(log.filter((l) => l.method === 'eth_blockNumber')).toHaveLength(1);
    // 5 scalars + 3 tokens x 3 reads
    expect(blocks).toHaveLength(14);
    expect(new Set(blocks)).toEqual(new Set([numberToHex(4242n)]));
    assertNoLogs(log);
  });

  it('uses the given block for every call and never reads the latest block', async () => {
    const { reader, log, blocks } = setup({ tokens: TOKENS });
    const snap = await reader.snapshot({ blockNumber: 77n });
    expect(snap.blockNumber).toBe(77n);
    expect(log.some((l) => l.method === 'eth_blockNumber')).toBe(false);
    expect(blocks.length).toBeGreaterThan(0);
    expect(blocks.every((b) => b === numberToHex(77n))).toBe(true);
    assertNoLogs(log);
  });

  it('handles zero tokens and an unset resolver', async () => {
    const { reader, log } = setup({ tokens: [], resolver: zeroAddress });
    const snap = await reader.snapshot({ blockNumber: 5n });
    expect(snap.tokenCount).toBe(0);
    expect(snap.tokens).toEqual([]);
    expect(snap.failedIndexes).toEqual([]);
    expect(snap.partial).toBe(false);
    expect(snap.resolverSet).toBe(false);
    expect(snap.disputeResolver).toBe(zeroAddress);
    assertNoLogs(log);
  });

  it('three tokens with one failing leaves the others', async () => {
    const { reader, log } = setup({ tokens: TOKENS, failAt: new Set([1]) });
    const snap = await reader.snapshot({ blockNumber: 9n });
    expect(snap.tokenCount).toBe(3);
    expect(snap.failedIndexes).toEqual([1]);
    expect(snap.tokens.map((t) => t.index)).toEqual([0, 2]);
    expect(snap.tokens.map((t) => t.token)).toEqual([TOKENS[0], TOKENS[2]]);
    expect(snap.partial).toBe(true);
    assertNoLogs(log);
  });

  it('a failed decimals read gives null and marks partial', async () => {
    const { reader } = setup({ tokens: TOKENS, failDecimalsOf: new Set([TOKENS[2]]) });
    const snap = await reader.snapshot({ blockNumber: 9n });
    expect(snap.failedIndexes).toEqual([]);
    expect(snap.tokens[2]).toEqual({ index: 2, token: TOKENS[2], decimals: null, supported: true });
    expect(snap.tokens[0].decimals).toBe(6);
    expect(snap.partial).toBe(true);
  });

  it('a failed count is an error', async () => {
    const { reader, log } = setup({ tokens: TOKENS, failCount: true });
    await expect(reader.snapshot({ blockNumber: 9n })).rejects.toThrow();
    assertNoLogs(log);
  });

  it('refuses a count above maxTokens', async () => {
    const mock = mockTransport({ tokens: TOKENS });
    const client = createPublicClient({ chain: sepolia, transport: custom({ request: mock.request }, { retryCount: 0 }) });
    const reader = createStakingReader({ client, address: STAKING, maxTokens: 2 });
    await expect(reader.snapshot({ blockNumber: 1n })).rejects.toThrow(/exceeds limit/);
    expect(mock.blocks).toHaveLength(5);
  });
});
