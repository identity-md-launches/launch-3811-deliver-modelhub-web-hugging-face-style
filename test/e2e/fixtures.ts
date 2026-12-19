import 'fake-indexeddb/auto';
/**
 * Synthetic fixtures for the end-to-end tests. Nothing here touches the network:
 * the RPC transport answers eth_call from decoded ABI calldata, and the gateway
 * serves real CAR files whose root CID is the SHA-256 of the manifest bytes, so
 * the production verifier runs unmodified.
 */
import { blockLength, createWriter, headerLength, type Block } from '@ipld/car/buffer-writer';
import { CID } from 'multiformats/cid';
import { sha256 } from 'multiformats/hashes/sha2';
import {
  custom, decodeFunctionData, encodeFunctionResult, numberToHex, zeroAddress, zeroHash,
  type Abi, type Hex, type Transport,
} from 'viem';
import { registryAbi } from '../../src/chain/registry';
import { reputationAbi } from '../../src/chain/reputation';
import { securityStakingReadAbi } from '../../src/chain/staking';
import { sha256HexOfText } from '../../src/manifest';
import { resolveSettings } from '../../src/settings';

export const testSettings = resolveSettings({
  rpcUrl: 'https://rpc.test/',
  ipfsGatewayUrl: 'https://gateway.test/ipfs/',
  arweaveGatewayUrl: 'https://arweave.test/',
});

export const address = (n: number): Hex => `0x${n.toString(16).padStart(40, '0')}`;
export const bytes32 = (n: number): Hex => `0x${n.toString(16).padStart(64, '0')}`;

const encoder = new TextEncoder();

async function carFor(json: string) {
  const blockBytes = new Uint8Array(encoder.encode(json));
  const cid = CID.createV1(0x55, await sha256.digest(blockBytes)) as Block['cid'];
  const block = { cid, bytes: blockBytes };
  const header = { roots: [cid] };
  const writer = createWriter(new ArrayBuffer(headerLength(header) + blockLength(block)), header);
  writer.write(block);
  return { cid: cid.toString(), body: new Uint8Array(writer.close()) };
}

const readmeAlpha = '# Alpha base\n\nVerified README text.\n';
const readmeFinetune = '# Alpha finetune\n\nDerived from alpha-base.\n';

function alphaManifest(release: string) {
  const sha = sha256HexOfText('abc');
  return {
    schema: 'modelhub.manifest/1',
    name: 'alpha-base',
    license: 'apache-2.0',
    links: [{ rel: 'homepage', href: 'https://example.test/alpha' }],
    hardware: { minRamGb: 8, minVramGb: 6, accelerators: ['cuda'], notes: `release ${release}` },
    readme: { uri: 'README.md', content: readmeAlpha, sha256: sha256HexOfText(readmeAlpha) },
    mergeParents: [],
    builds: [{
      id: 'q4',
      format: 'gguf',
      quantization: 'Q4_K_M',
      bittorrent: { infoHash: 'a'.repeat(40) },
      sizeBytes: 3,
      sha256: sha,
      shards: [{
        index: 0,
        path: 'alpha-q4.gguf',
        sizeBytes: 3,
        sha256: sha,
        sources: [
          { type: 'https', ref: 'https://example.test/alpha-q4.gguf' },
          { type: 'swarm', ref: 'swarm-ref-1' },
          { type: 'ipfs', ref: 'bafkreiaimmcdrjwxfvrxqxi43gpzz57khzp553n4hf2bg2cireykuqmw6e' },
        ],
      }],
    }],
  };
}

const finetuneManifest = {
  schema: 'modelhub.manifest/1',
  name: 'alpha-finetune',
  license: 'mit',
  links: [],
  hardware: { minRamGb: null, minVramGb: null, accelerators: [], notes: '' },
  readme: { uri: 'README.md', content: readmeFinetune, sha256: sha256HexOfText(readmeFinetune) },
  mergeParents: [],
  builds: [{
    id: 'ft',
    format: 'safetensors',
    sizeBytes: 3,
    sha256: sha256HexOfText('abc'),
    shards: [{ index: 0, path: 'ft.safetensors', sizeBytes: 3, sha256: sha256HexOfText('abc'), sources: [] }],
  }],
};

export const IDS = {
  repoA: bytes32(0xa1),
  repoB: bytes32(0xb1),
  commitA1: bytes32(0xc1),
  commitA2: bytes32(0xc2),
  commitB1: bytes32(0xd1),
} as const;

export const OWNERS = {
  alpha: address(0x1),
  finetune: address(0x2),
  maintainer: address(0x3),
  pending: address(0x4),
  registry: address(0xaa),
  treasury: address(0x52),
  resolver: address(0x53),
  token: address(0x70),
} as const;

type Handler = (args: readonly any[]) => unknown;

function missing(what: string): never {
  throw new Error(`fixture has no ${what}`);
}

export interface RpcOptions {
  fail?: boolean;
  chainId?: number;
  /** Runs before each decoded eth_call; may delay it or throw to fail just that call. */
  intercept?: (functionName: string, args: readonly unknown[]) => void | Promise<void>;
}

export interface Fixtures {
  /** Every JSON-RPC method requested through `rpc` transports. */
  readonly methods: Set<string>;
  /** Every decoded eth_call as [lowercase contract address, functionName, args]. */
  readonly calls: [string, string, readonly unknown[]][];
  /** A viem transport answering the view ABIs; `fail` rejects every request. */
  rpc(options?: RpcOptions): Transport;
  /** A gateway fetch serving CAR files; `fail` answers 503 for every request. */
  gateway(options?: { fail?: boolean }): typeof globalThis.fetch;
}

export async function buildFixtures(): Promise<Fixtures> {
  const v1 = await carFor(JSON.stringify(alphaManifest('0.1')));
  const v2 = await carFor(JSON.stringify(alphaManifest('0.2')));
  const ft = await carFor(JSON.stringify(finetuneManifest));
  const bodies = new Map([v1, v2, ft].map((car) => [car.cid, car.body] as const));

  const repos: Record<string, unknown> = {
    [IDS.repoA]: {
      owner: OWNERS.alpha, pendingOwner: zeroAddress, maintainer: OWNERS.maintainer, roleEpoch: 2n,
      createdAt: 1_700_000_000n, commitCount: 2n, relation: 0, baseRepoId: zeroHash, headCommitHash: IDS.commitA2,
    },
    [IDS.repoB]: {
      owner: OWNERS.finetune, pendingOwner: OWNERS.pending, maintainer: OWNERS.finetune, roleEpoch: 1n,
      createdAt: 1_700_000_100n, commitCount: 1n, relation: 1, baseRepoId: IDS.repoA, headCommitHash: IDS.commitB1,
    },
  };
  const slugs: Record<string, string> = { [IDS.repoA]: 'alpha-base', [IDS.repoB]: 'alpha-finetune' };
  const heads: Record<string, Hex> = { [IDS.repoA]: IDS.commitA2, [IDS.repoB]: IDS.commitB1 };
  const commits: Record<string, unknown> = {
    [IDS.commitA1]: {
      commitHash: IDS.commitA1, parentHash: zeroHash, repoId: IDS.repoA, index: 0n,
      timestamp: 1_700_000_000n, author: OWNERS.alpha, manifestCID: v1.cid, changelogURI: '',
    },
    [IDS.commitA2]: {
      commitHash: IDS.commitA2, parentHash: IDS.commitA1, repoId: IDS.repoA, index: 1n,
      timestamp: 1_700_000_050n, author: OWNERS.alpha, manifestCID: v2.cid, changelogURI: 'https://example.test/changelog',
    },
    [IDS.commitB1]: {
      commitHash: IDS.commitB1, parentHash: zeroHash, repoId: IDS.repoB, index: 0n,
      timestamp: 1_700_000_100n, author: OWNERS.finetune, manifestCID: ft.cid, changelogURI: '',
    },
  };
  const history: Record<string, Hex[]> = { [IDS.repoA]: [IDS.commitA1, IDS.commitA2], [IDS.repoB]: [IDS.commitB1] };
  const derivatives: Record<string, Hex[]> = { [IDS.repoA]: [IDS.repoB], [IDS.repoB]: [] };
  const repoIds = [IDS.repoA, IDS.repoB];
  const idOfSlug: Record<string, Hex> = { 'alpha-base': IDS.repoA, 'alpha-finetune': IDS.repoB };

  const attestation = {
    identityRegistry: OWNERS.registry, agentId: 7n, attester: address(0x9), commitHash: IDS.commitA2,
    schema: zeroHash, claimHash: zeroHash, timestamp: 1_700_000_200n, claimURI: 'https://example.test/claim',
  };
  const benchmark = {
    identityRegistry: OWNERS.registry, reputationRegistry: address(0xab), agentId: 7n, subjectAgentId: 8n,
    attester: address(0x9), commitHash: IDS.commitA2, value: 9500n, valueDecimals: 2, feedbackIndex: 1n,
    timestamp: 1_700_000_300n, resultHash: zeroHash, benchmarkTag: 'accuracy', resultURI: 'https://example.test/result',
  };

  const registry: Record<string, Handler> = {
    repoCount: () => BigInt(repoIds.length),
    repoIdsPage: ([offset, limit]) => repoIds.slice(Number(offset), Number(offset) + Number(limit)),
    getRepo: ([id]) => repos[id] ?? missing('repo'),
    slugOf: ([id]) => slugs[id] ?? missing('slug'),
    headOf: ([id]) => heads[id] ?? zeroHash,
    getCommit: ([hash]) => commits[hash] ?? missing('commit'),
    repoIdOf: ([slug]) => idOfSlug[slug] ?? zeroHash,
    commitHashesPage: ([id, offset, limit]) => (history[id] ?? []).slice(Number(offset), Number(offset) + Number(limit)),
    derivativesPage: ([id, offset, limit]) => (derivatives[id] ?? []).slice(Number(offset), Number(offset) + Number(limit)),
  };

  const reputation: Record<string, Handler> = {
    attestationCountOf: ([hash]) => (hash === IDS.commitA2 ? 1n : 0n),
    attestationIdAt: ([hash, index]) => (hash === IDS.commitA2 && index === 0n ? 1n : missing('attestation')),
    getAttestation: ([id]) => (id === 1n ? attestation : missing('attestation')),
    benchmarkCountOf: ([hash]) => (hash === IDS.commitA2 ? 1n : 0n),
    benchmarkIdAt: ([hash, index]) => (hash === IDS.commitA2 && index === 0n ? 1n : missing('benchmark')),
    getBenchmark: ([id]) => (id === 1n ? benchmark : missing('benchmark')),
  };

  const staking: Record<string, Handler> = {
    owner: () => OWNERS.registry,
    treasury: () => OWNERS.treasury,
    disputeResolver: () => OWNERS.resolver,
    disputeThreshold: () => 3n,
    supportedStablecoinCount: () => 1n,
    supportedStablecoinAt: () => OWNERS.token,
    isSupportedStablecoin: () => true,
    stablecoinDecimals: () => 6,
  };

  const handlers: Record<string, Handler> = { ...registry, ...reputation, ...staking };

  const methods = new Set<string>();
  /** Every decoded contract call, in order, as [contract address, functionName, args]. */
  const calls: [string, string, readonly unknown[]][] = [];

  return {
    methods,
    calls,
    rpc(options = {}) {
      const abis = new Map<string, Abi>([
        [testSettings.modelRegistryAddress.toLowerCase(), registryAbi as Abi],
        [testSettings.agentReputationAdapterAddress.toLowerCase(), reputationAbi as Abi],
        [testSettings.securityStakingAddress.toLowerCase(), securityStakingReadAbi as Abi],
      ]);
      return custom({
        async request({ method, params }) {
          methods.add(method);
          if (options.fail) throw new Error('RPC endpoint unavailable');
          if (method === 'eth_chainId') return numberToHex(options.chainId ?? 11155111);
          if (method === 'eth_blockNumber') return numberToHex(7_000_000n);
          if (method !== 'eth_call') throw new Error(`unsupported method ${method}`);
          const [call] = params as [{ to?: string; data?: Hex }];
          const abi = abis.get(call.to?.toLowerCase() ?? '');
          if (!abi || !call.data) throw new Error('call to an unmocked contract');
          const { functionName, args } = decodeFunctionData({ abi, data: call.data });
          calls.push([call.to?.toLowerCase() ?? '', functionName, args ?? []]);
          await options.intercept?.(functionName, args ?? []);
          const handler = handlers[functionName];
          if (!handler) throw new Error(`unmocked ${functionName}`);
          return encodeFunctionResult({ abi, functionName, result: handler(args ?? []) } as never);
        },
      });
    },
    gateway(options = {}) {
      const serve = async (input: Parameters<typeof fetch>[0]) => {
        if (options.fail) return new Response('gateway unavailable', { status: 503 });
        const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const cid = new URL(href).pathname.split('/').pop() ?? '';
        const body = bodies.get(cid);
        if (!body) return new Response('not found', { status: 404 });
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(body);
            controller.close();
          },
        });
        return new Response(stream, { headers: { 'Content-Type': 'application/vnd.ipld.car' } });
      };
      return serve as typeof globalThis.fetch;
    },
  };
}
