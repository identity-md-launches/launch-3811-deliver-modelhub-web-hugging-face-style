import { zeroAddress, type Address, type Chain, type Client, type Transport } from 'viem';
import { getBlockNumber, readContract } from 'viem/actions';
import { securityStakingReadAbi } from './abi.ts';

/**
 * Client policy notice shown permanently on the staking view. The contract has
 * no getter for it; it is a fixed string decided by this client.
 */
export const FROZEN_NOTICE = 'Frozen (v1 held): REL-01, same-commit voting, SS-02, SS-06' as const;

/** Default upper bound on `supportedStablecoinCount` before a snapshot refuses to fan out. */
export const DEFAULT_MAX_TOKENS = 256;

/**
 * Any viem client able to perform `eth_call` and `eth_blockNumber`, such as
 * `createPublicClient({ chain: sepolia, transport: http(url) })`.
 */
export type StakingClient = Client<Transport, Chain | undefined>;

/** Options for {@link createStakingReader}. */
export interface StakingReaderOptions {
  /** viem public client (for example `createPublicClient({ chain: sepolia, transport })`). */
  client: StakingClient;
  /** SecurityStaking contract address. */
  address: Address;
  /** Refuse snapshots whose token count exceeds this (default {@link DEFAULT_MAX_TOKENS}). */
  maxTokens?: number;
}

/** One supported stablecoin as read at the snapshot block. */
export interface StakingToken {
  /** Index passed to `supportedStablecoinAt`. */
  index: number;
  /** Token address returned by `supportedStablecoinAt(index)`. */
  token: Address;
  /** `stablecoinDecimals(token)`, or `null` when that read failed. */
  decimals: number | null;
  /** `isSupportedStablecoin(token)`, or `null` when that read failed. */
  supported: boolean | null;
}

/** All SecurityStaking values read at a single block. */
export interface StakingSnapshot {
  /** Block every value was read at. */
  blockNumber: bigint;
  owner: Address;
  treasury: Address;
  disputeResolver: Address;
  /** `false` when `disputeResolver` is the zero address. */
  resolverSet: boolean;
  disputeThreshold: bigint;
  /** `supportedStablecoinCount()`. */
  tokenCount: number;
  /** Tokens whose address read succeeded, in index order. */
  tokens: StakingToken[];
  /** Indexes whose `supportedStablecoinAt` read failed (absent from `tokens`). */
  failedIndexes: number[];
  /** `true` when any index failed or any token field is `null`. */
  partial: boolean;
}

/** Options for {@link StakingReader.snapshot}. */
export interface SnapshotOptions {
  /** Block to read at; when omitted the latest block number is read once and used for every call. */
  blockNumber?: bigint;
}

/** Read-only SecurityStaking reader. Nothing here signs, sends or simulates a transaction. */
export interface StakingReader {
  /** Contract address this reader targets. */
  readonly address: Address;
  /**
   * Read owner, treasury, dispute resolver, threshold and every supported
   * token at one block. A failed scalar or count read rejects; a failed
   * per-token read is reported in `failedIndexes` / `null` fields.
   */
  snapshot(options?: SnapshotOptions): Promise<StakingSnapshot>;
}

/**
 * Create a read-only reader for the SecurityStaking contract.
 *
 * @example
 * const reader = createStakingReader({ client: createPublicClient({ chain: sepolia, transport: http() }), address });
 * const snap = await reader.snapshot();
 */
export function createStakingReader({ client, address, maxTokens = DEFAULT_MAX_TOKENS }: StakingReaderOptions): StakingReader {
  const abi = securityStakingReadAbi;

  async function snapshot(options: SnapshotOptions = {}): Promise<StakingSnapshot> {
    const blockNumber = options.blockNumber ?? (await getBlockNumber(client, { cacheTime: 0 }));
    const at = { address, abi, blockNumber } as const;

    const [owner, treasury, disputeResolver, disputeThreshold, count] = await Promise.all([
      readContract(client, { ...at, functionName: 'owner' }),
      readContract(client, { ...at, functionName: 'treasury' }),
      readContract(client, { ...at, functionName: 'disputeResolver' }),
      readContract(client, { ...at, functionName: 'disputeThreshold' }),
      readContract(client, { ...at, functionName: 'supportedStablecoinCount' }),
    ]);

    if (count > BigInt(maxTokens)) {
      throw new Error(`supportedStablecoinCount ${count} exceeds limit ${maxTokens}`);
    }
    const tokenCount = Number(count);

    const results = await Promise.all(
      Array.from({ length: tokenCount }, async (_, index): Promise<StakingToken | number> => {
        let token: Address;
        try {
          token = await readContract(client, { ...at, functionName: 'supportedStablecoinAt', args: [BigInt(index)] });
        } catch {
          return index;
        }
        const [decimals, supported] = await Promise.allSettled([
          readContract(client, { ...at, functionName: 'stablecoinDecimals', args: [token] }),
          readContract(client, { ...at, functionName: 'isSupportedStablecoin', args: [token] }),
        ]);
        return {
          index,
          token,
          decimals: decimals.status === 'fulfilled' ? decimals.value : null,
          supported: supported.status === 'fulfilled' ? supported.value : null,
        };
      }),
    );

    const tokens: StakingToken[] = [];
    const failedIndexes: number[] = [];
    for (const r of results) {
      if (typeof r === 'number') failedIndexes.push(r);
      else tokens.push(r);
    }
    const partial = failedIndexes.length > 0 || tokens.some((t) => t.decimals === null || t.supported === null);

    return {
      blockNumber,
      owner,
      treasury,
      disputeResolver,
      resolverSet: disputeResolver.toLowerCase() !== zeroAddress,
      disputeThreshold,
      tokenCount,
      tokens,
      failedIndexes,
      partial,
    };
  }

  return { address, snapshot };
}
