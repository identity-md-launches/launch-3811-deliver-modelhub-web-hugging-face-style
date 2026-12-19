// Shared fixtures: a mocked Sepolia RPC (eth_call only) and a mocked trustless IPFS gateway.
import { ModelRegistryAbi } from '../src/abi/ModelRegistry.ts';
import { AgentReputationAdapterAbi } from '../src/abi/AgentReputationAdapter.ts';
import { SecurityStakingAbi } from '../src/abi/SecurityStaking.ts';
import type { AbiFunction } from '../src/lib/abi.ts';
import { decodeTuple, encodeTuple, selector } from '../src/lib/abi.ts';
import { base32Encode } from '../src/lib/cid.ts';
import { bytesToHex, hexToBytes, utf8 } from '../src/lib/bytes.ts';
import { sha256 } from '../src/lib/sha256.ts';
import { DEFAULTS } from '../src/lib/settings.ts';
import type { Settings } from '../src/lib/settings.ts';

export const h32 = (n: number): string => '0x' + n.toString(16).padStart(64, '0');
export const addr = (n: number): string => '0x' + n.toString(16).padStart(40, '0');
export const Z32 = h32(0);
export const Z20 = addr(0);

export function rawCid(bytes: Uint8Array): string {
  return 'b' + base32Encode(new Uint8Array([0x01, 0x55, 0x12, 0x20, ...sha256(bytes)]));
}
export const readmeText = '# Tiny Llama\n\nA **test** model. See [docs](https://example.org/docs).\n\n- fast\n- small\n';
export const readmeBytes = utf8(readmeText);
export const README_CID = rawCid(readmeBytes);
export function manifestJson(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema: 'modelhub.manifest/1', name: 'Tiny Llama 1B', license: 'apache-2.0',
    links: [{ rel: 'homepage', href: 'https://example.org' }],
    hardware: { minRamGb: 4, minVramGb: 6, accelerators: ['cuda'], notes: '' },
    readme: { uri: `ipfs://${README_CID}`, sha256: bytesToHex(sha256(readmeBytes)).slice(2) },
    mergeParents: [],
    builds: [{
      id: 'q4', format: 'gguf', quantization: 'Q4_K_M', bittorrent: { infoHash: 'a'.repeat(40) }, sizeBytes: 11, sha256: bytesToHex(sha256(utf8('hello world'))).slice(2),
      shards: [{ index: 0, path: 'model.gguf', sizeBytes: 11, sha256: bytesToHex(sha256(utf8('hello world'))).slice(2), sources: [{ type: 'https', ref: 'https://example.org/model.gguf' }, { type: 'gopher', ref: 'gopher://x' }] }],
    }],
    ...over,
  };
}

export interface MockRepo { id: string; slug: string; owner: string; relation: number; base: string; commits: { hash: string; parent: string; cid: string }[]; derivatives: string[] }
export function makeWorld() {
  const blocks = new Map<string, Uint8Array>();
  const put = (b: Uint8Array) => { const c = rawCid(b); blocks.set(c, b); return c; };
  put(readmeBytes);
  const m1 = put(utf8(JSON.stringify(manifestJson())));
  const m2 = put(utf8(JSON.stringify(manifestJson({ name: 'Tiny Llama 1B LoRA', hardware: { minRamGb: 2, minVramGb: null, accelerators: [], notes: 'cpu' }, mergeParents: [h32(0xc1)], builds: [] }))));
  const bad = put(utf8(JSON.stringify({ ...manifestJson(), schema: 'other/1' })));
  const repos: MockRepo[] = [
    { id: h32(0xa1), slug: 'acme/tiny-llama', owner: addr(0x11), relation: 0, base: Z32, commits: [{ hash: h32(0xc1), parent: Z32, cid: m1 }, { hash: h32(0xc2), parent: h32(0xc1), cid: m1 }], derivatives: [h32(0xa2)] },
    { id: h32(0xa2), slug: 'bob/tiny-llama-lora', owner: addr(0x22), relation: 3, base: h32(0xa1), commits: [{ hash: h32(0xd1), parent: Z32, cid: m2 }], derivatives: [] },
    { id: h32(0xa3), slug: 'eve/bad', owner: addr(0x33), relation: 1, base: Z32, commits: [{ hash: h32(0xe1), parent: Z32, cid: bad }], derivatives: [] },
  ];
  const regA = addr(0x1d1), regB = addr(0x1d2);
  const attestations = [
    { id: 1n, identityRegistry: regA, agentId: 7n, attester: addr(0x77), commitHash: h32(0xc2), schema: h32(5), claimHash: h32(6), timestamp: 1700000000n, claimURI: 'ipfs://x' },
    { id: 2n, identityRegistry: regB, agentId: 8n, attester: addr(0x78), commitHash: h32(0xc2), schema: h32(5), claimHash: h32(7), timestamp: 1700000001n, claimURI: '' },
  ];
  const benchmarks = [{ id: 9n, identityRegistry: regA, reputationRegistry: addr(0x1e1), agentId: 7n, subjectAgentId: 1n, attester: addr(0x77), commitHash: h32(0xc2), value: -1234n, valueDecimals: 2n, feedbackIndex: 0n, timestamp: 1700000002n, resultHash: h32(8), benchmarkTag: 'mmlu', resultURI: '' }];
  return { blocks, repos, attestations, benchmarks, regA, regB, manifests: { m1, m2, bad } };
}
export type World = ReturnType<typeof makeWorld>;

export function mockRpc(world: World, settings: Settings = DEFAULTS) {
  const methods: string[] = [];
  const byRepo = (id: string) => world.repos.find((r) => r.id === id.toLowerCase());
  const commitOf = (hash: string) => { for (const r of world.repos) { const c = r.commits.find((x) => x.hash === hash.toLowerCase()); if (c) return { r, c, i: r.commits.indexOf(c) }; } return null; };
  const handlers: Record<string, (a: unknown[]) => unknown[]> = {
    repoCount: () => [BigInt(world.repos.length)],
    repoIdsPage: ([o, l]) => [world.repos.slice(Number(o), Number(o) + Number(l)).map((r) => r.id)],
    repoIdOf: ([s]) => [world.repos.find((r) => r.slug === s)?.id ?? Z32],
    repoExists: ([id]) => [!!byRepo(id as string)],
    slugOf: ([id]) => [byRepo(id as string)?.slug ?? ''],
    getRepo: ([id]) => { const r = byRepo(id as string); return [r ? [r.owner, Z20, addr(0x99), 2n, 1690000000n, BigInt(r.commits.length), BigInt(r.relation), r.base, r.commits.at(-1)?.hash ?? Z32] : [Z20, Z20, Z20, 0n, 0n, 0n, 0n, Z32, Z32]]; },
    headOf: ([id]) => [byRepo(id as string)?.commits.at(-1)?.hash ?? Z32],
    commitExists: ([h]) => [!!commitOf(h as string)],
    repoOfCommit: ([h]) => [commitOf(h as string)?.r.id ?? Z32],
    getCommit: ([h]) => { const x = commitOf(h as string); return [x ? [x.c.hash, x.c.parent, x.r.id, BigInt(x.i), 1695000000n + BigInt(x.i), x.r.owner, x.c.cid, ''] : [Z32, Z32, Z32, 0n, 0n, Z20, '', '']]; },
    commitHashesPage: ([id, o, l]) => [(byRepo(id as string)?.commits ?? []).slice(Number(o), Number(o) + Number(l)).map((c) => c.hash)],
    derivativesPage: ([id, o, l]) => [(byRepo(id as string)?.derivatives ?? []).slice(Number(o), Number(o) + Number(l))],
    attestationCountOf: ([h]) => [BigInt(world.attestations.filter((a) => a.commitHash === h).length)],
    attestationIdAt: ([h, i]) => [world.attestations.filter((a) => a.commitHash === h)[Number(i)].id],
    getAttestation: ([id]) => { const a = world.attestations.find((x) => x.id === id)!; return [[a.identityRegistry, a.agentId, a.attester, a.commitHash, a.schema, a.claimHash, a.timestamp, a.claimURI]]; },
    benchmarkCountOf: ([h]) => [BigInt(world.benchmarks.filter((a) => a.commitHash === h).length)],
    benchmarkIdAt: ([h, i]) => [world.benchmarks.filter((a) => a.commitHash === h)[Number(i)].id],
    getBenchmark: ([id]) => { const b = world.benchmarks.find((x) => x.id === id)!; return [[b.identityRegistry, b.reputationRegistry, b.agentId, b.subjectAgentId, b.attester, b.commitHash, b.value, b.valueDecimals, b.feedbackIndex, b.timestamp, b.resultHash, b.benchmarkTag, b.resultURI]]; },
    owner: () => [addr(0x501)], pendingOwner: () => [Z20], treasury: () => [addr(0x502)], disputeResolver: () => [addr(0x503)],
    disputeThreshold: () => [3n], modelRegistry: () => [settings.registry], supportedStablecoinCount: () => [1n],
    supportedStablecoinAt: () => [addr(0x5c)], stablecoinDecimals: () => [6n], minStakeFor: () => [1000000n],
  };
  const table = new Map<string, { fn: AbiFunction; to: string }>();
  for (const [to, abi] of [[settings.registry, ModelRegistryAbi], [settings.reputation, AgentReputationAdapterAbi], [settings.staking, SecurityStakingAbi]] as const)
    for (const fn of abi) table.set(`${to.toLowerCase()}:${selector(fn)}`, { fn, to });
  const fetcher = async (_url: string, init: { body: string }) => {
    const req = JSON.parse(init.body) as { id: number; method: string; params: [{ to: string; data: string }] };
    methods.push(req.method);
    if (req.method === 'eth_chainId') return { ok: true, status: 200, json: async () => ({ id: req.id, result: '0xaa36a7' }) };
    if (req.method !== 'eth_call') return { ok: true, status: 200, json: async () => ({ id: req.id, error: { message: 'method not allowed in mock' } }) };
    const { to, data } = req.params[0];
    const hit = table.get(`${to.toLowerCase()}:${data.slice(0, 10)}`);
    if (!hit || !handlers[hit.fn.name]) return { ok: true, status: 200, json: async () => ({ id: req.id, result: '0x' }) };
    const args = decodeTuple(hit.fn.inputs, hexToBytes(data.slice(10)), 0);
    const result = bytesToHex(encodeTuple(hit.fn.outputs, handlers[hit.fn.name](args)));
    return { ok: true, status: 200, json: async () => ({ id: req.id, result }) };
  };
  return { fetcher, methods };
}

export function mockGateway(world: World) {
  const urls: string[] = [];
  const http = async (url: string): Promise<Response> => {
    urls.push(url);
    const m = /\/ipfs\/([a-z0-9]+)\?format=raw$/.exec(url);
    const b = m ? world.blocks.get(m[1]) : undefined;
    return b ? new Response(b as BodyInit, { status: 200 }) : new Response('nope', { status: 404 });
  };
  return { http, urls };
}
