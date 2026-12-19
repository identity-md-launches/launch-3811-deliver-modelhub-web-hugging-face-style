import type { Address, Hex, PublicClient } from 'viem';
import { reputationAbi } from './abi';

/** An attestation stored by AgentReputationAdapter. These fields are claims, not verdicts. */
export interface Attestation {
  readonly identityRegistry: Address;
  readonly agentId: bigint;
  readonly attester: Address;
  readonly commitHash: Hex;
  readonly schema: Hex;
  readonly claimHash: Hex;
  readonly timestamp: bigint;
  readonly claimURI: string;
}

/** A benchmark stored by AgentReputationAdapter. These fields are claims, not scores or audits. */
export interface Benchmark {
  readonly identityRegistry: Address;
  readonly reputationRegistry: Address;
  readonly agentId: bigint;
  readonly subjectAgentId: bigint;
  readonly attester: Address;
  readonly commitHash: Hex;
  readonly value: bigint;
  readonly valueDecimals: number;
  readonly feedbackIndex: bigint;
  readonly timestamp: bigint;
  readonly resultHash: Hex;
  readonly benchmarkTag: string;
  readonly resultURI: string;
}

/** A bounded page result. `failed` contains zero-based page indexes that reverted. */
export interface ReputationPage<T> {
  readonly total: bigint;
  readonly items: readonly T[];
  readonly failed: readonly number[];
}

/** Page parameters for per-commit reputation records. */
export interface ReputationPageRequest {
  readonly offset: number;
  readonly limit: number;
}

/** The read-only adapter calls exposed by the reputation module. */
export interface ReputationReader {
  readonly attestationCountOf: (commitHash: Hex) => Promise<bigint>;
  readonly attestationIdAt: (commitHash: Hex, index: bigint) => Promise<bigint>;
  readonly getAttestation: (attestationId: bigint) => Promise<Attestation>;
  readonly benchmarkCountOf: (commitHash: Hex) => Promise<bigint>;
  readonly benchmarkIdAt: (commitHash: Hex, index: bigint) => Promise<bigint>;
  readonly getBenchmark: (benchmarkId: bigint) => Promise<Benchmark>;
  readonly attestationsOf: (commitHash: Hex, page: ReputationPageRequest) => Promise<ReputationPage<Attestation>>;
  readonly benchmarksOf: (commitHash: Hex, page: ReputationPageRequest) => Promise<ReputationPage<Benchmark>>;
}

/** Options accepted by {@link createReputationReader}. */
export interface ReputationReaderOptions {
  readonly client: PublicClient;
  readonly address: Address;
}

const MAX_CONCURRENCY = 4;

function validatePage(page: ReputationPageRequest): void {
  if (!Number.isSafeInteger(page.offset) || page.offset < 0) throw new RangeError('offset must be a non-negative safe integer');
  if (!Number.isSafeInteger(page.limit) || page.limit < 0) throw new RangeError('limit must be a non-negative safe integer');
}

async function pageRecords<T>(
  total: bigint,
  page: ReputationPageRequest,
  fetch: (index: bigint) => Promise<T>,
): Promise<ReputationPage<T>> {
  validatePage(page);
  const first = BigInt(page.offset);
  const available = total > first ? total - first : 0n;
  const amount = available < BigInt(page.limit) ? available : BigInt(page.limit);
  if (amount > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('page is too large to index safely');

  const indexes = Array.from({ length: Number(amount) }, (_, i) => page.offset + i);
  const items: T[] = [];
  const failed: number[] = [];
  let cursor = 0;
  async function worker(): Promise<void> {
    while (true) {
      const position = cursor++;
      if (position >= indexes.length) return;
      const index = indexes[position];
      try {
        items[position] = await fetch(BigInt(index));
      } catch {
        failed.push(index);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(MAX_CONCURRENCY, indexes.length) }, worker));
  return { total, items: items.filter((item): item is T => item !== undefined), failed: failed.sort((a, b) => a - b) };
}

/**
 * Creates a reader for the AgentReputationAdapter. It performs only `eth_call`-backed
 * view reads; it never reads logs or sends transactions.
 */
export function createReputationReader({ client, address }: ReputationReaderOptions): ReputationReader {
  const attestationCountOf = (commitHash: Hex) => client.readContract({ address, abi: reputationAbi, functionName: 'attestationCountOf', args: [commitHash] });
  const attestationIdAt = (commitHash: Hex, index: bigint) => client.readContract({ address, abi: reputationAbi, functionName: 'attestationIdAt', args: [commitHash, index] });
  const getAttestation = (attestationId: bigint) => client.readContract({ address, abi: reputationAbi, functionName: 'getAttestation', args: [attestationId] });
  const benchmarkCountOf = (commitHash: Hex) => client.readContract({ address, abi: reputationAbi, functionName: 'benchmarkCountOf', args: [commitHash] });
  const benchmarkIdAt = (commitHash: Hex, index: bigint) => client.readContract({ address, abi: reputationAbi, functionName: 'benchmarkIdAt', args: [commitHash, index] });
  const getBenchmark = (benchmarkId: bigint) => client.readContract({ address, abi: reputationAbi, functionName: 'getBenchmark', args: [benchmarkId] });

  return {
    attestationCountOf,
    attestationIdAt,
    getAttestation,
    benchmarkCountOf,
    benchmarkIdAt,
    getBenchmark,
    async attestationsOf(commitHash, page) {
      const total = await attestationCountOf(commitHash);
      return pageRecords(total, page, async (index) => getAttestation(await attestationIdAt(commitHash, index)));
    },
    async benchmarksOf(commitHash, page) {
      const total = await benchmarkCountOf(commitHash);
      return pageRecords(total, page, async (index) => getBenchmark(await benchmarkIdAt(commitHash, index)));
    },
  };
}

/** Groups records by lowercased identity-registry address, preserving first-seen key order. */
export function groupByRegistry<T extends { readonly identityRegistry: string }>(records: readonly T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const record of records) {
    const key = record.identityRegistry.toLowerCase();
    const group = groups.get(key);
    if (group) group.push(record);
    else groups.set(key, [record]);
  }
  return groups;
}

/** Formats a signed integer with an exact, non-exponential decimal scale. */
export function formatBenchmarkValue(value: bigint, valueDecimals: number): string {
  if (!Number.isInteger(valueDecimals) || valueDecimals < 0 || valueDecimals > 255) {
    throw new RangeError('valueDecimals must be an integer from 0 to 255');
  }
  const negative = value < 0n;
  const digits = (negative ? -value : value).toString();
  if (valueDecimals === 0) return `${negative ? '-' : ''}${digits}`;
  const padded = digits.padStart(valueDecimals + 1, '0');
  const split = padded.length - valueDecimals;
  return `${negative ? '-' : ''}${padded.slice(0, split)}.${padded.slice(split)}`;
}

export { reputationAbi } from './abi';
