// Data layer: view calls against ModelRegistry, AgentReputationAdapter and SecurityStaking,
// plus verified retrieval of manifests and READMEs. No logs, no writes, no wallet.
import { ModelRegistryAbi } from '../abi/ModelRegistry.ts';
import { AgentReputationAdapterAbi } from '../abi/AgentReputationAdapter.ts';
import { SecurityStakingAbi } from '../abi/SecurityStaking.ts';
import { RpcClient } from './rpc.ts';
import type { FetchLike } from './rpc.ts';
import type { Settings } from './settings.ts';
import { trimSlash } from './settings.ts';
import type { KV } from './cache.ts';
import type { ArweaveTx, ContentRef } from './cid.ts';
import { fetchVerifiedIpfs, parseContentRef, verifyArweave } from './cid.ts';
import type { Manifest } from './manifest.ts';
import { MAX_MANIFEST_BYTES, normalizeSha, parseManifestBytes } from './manifest.ts';
import { b64urlEncode, bytesToHex } from './bytes.ts';
import { sha256 } from './sha256.ts';

export const RELATIONS = ['BASE', 'FINETUNE', 'QUANTIZED', 'ADAPTER', 'MERGE'] as const;
export const RELATION_LABELS: Record<string, string> = { BASE: 'Base model', FINETUNE: 'Fine-tune', QUANTIZED: 'Quantized', ADAPTER: 'Adapter', MERGE: 'Merge', UNKNOWN: 'Unknown relation' };
export type Relation = (typeof RELATIONS)[number] | 'UNKNOWN';
export const ZERO32 = '0x' + '0'.repeat(64);
export const ZERO_ADDR = '0x' + '0'.repeat(40);
export const isHash32 = (s: string): boolean => /^0x[0-9a-fA-F]{64}$/.test(s);

export interface Repo { id: string; slug: string; owner: string; pendingOwner: string; maintainer: string; roleEpoch: bigint; createdAt: bigint; commitCount: bigint; relation: Relation; baseRepoId: string; headCommitHash: string }
export interface Commit { commitHash: string; parentHash: string; repoId: string; index: bigint; timestamp: bigint; author: string; manifestCID: string; changelogURI: string }
export interface Attestation { id: bigint; identityRegistry: string; agentId: bigint; attester: string; commitHash: string; schema: string; claimHash: string; timestamp: bigint; claimURI: string }
export interface Benchmark { id: bigint; identityRegistry: string; reputationRegistry: string; agentId: bigint; subjectAgentId: bigint; attester: string; commitHash: string; value: bigint; valueDecimals: number; feedbackIndex: bigint; timestamp: bigint; resultHash: string; benchmarkTag: string; resultURI: string }
export interface ManifestState { status: 'ok' | 'error'; manifest?: Manifest; error?: string; cid: string }
export interface RepoSummary { repo: Repo; head: Commit | null; manifest: ManifestState | null }
export interface ClaimGroup { registry: string; attestations: Attestation[]; benchmarks: Benchmark[] }
export interface StakingInfo { owner: string; pendingOwner: string; treasury: string; disputeResolver: string; disputeThreshold: bigint; modelRegistry: string; tokens: { address: string; decimals: number | null; minStake: bigint | null }[] }

export class CommitMismatchError extends Error {
  constructor(commit: string, repoId: string, actual: string) {
    super(actual === ZERO32 ? `Commit ${commit} is not recorded in this registry.` : `Commit ${commit} belongs to repo ${actual}, not ${repoId}. Its claims are not shown here.`);
    this.name = 'CommitMismatchError';
  }
}
const lower = (s: string): string => s.toLowerCase();

export class Hub {
  readonly rpc: RpcClient;
  readonly settings: Settings;
  private kv: KV;
  private http: (url: string, init?: { headers?: Record<string, string> }) => Promise<Response>;
  constructor(settings: Settings, kv: KV, opts: { rpcFetch?: FetchLike; http?: (url: string, init?: { headers?: Record<string, string> }) => Promise<Response> } = {}) {
    this.settings = settings;
    this.kv = kv;
    this.rpc = new RpcClient(settings.rpcUrl, opts.rpcFetch);
    this.http = opts.http ?? ((u, i) => fetch(u, i));
  }
  private reg<T>(name: string, args: unknown[] = []): Promise<T> { return this.rpc.call<T>(this.settings.registry, ModelRegistryAbi, name, args); }
  private rep<T>(name: string, args: unknown[] = []): Promise<T> { return this.rpc.call<T>(this.settings.reputation, AgentReputationAdapterAbi, name, args); }
  private stk<T>(name: string, args: unknown[] = []): Promise<T> { return this.rpc.call<T>(this.settings.staking, SecurityStakingAbi, name, args); }

  async repoCount(): Promise<bigint> { return this.reg<bigint>('repoCount'); }
  async repoIdsPage(offset: number, limit: number): Promise<string[]> { return this.reg<string[]>('repoIdsPage', [BigInt(offset), BigInt(limit)]); }
  async repoIdOf(slug: string): Promise<string | null> {
    const id = await this.reg<string>('repoIdOf', [slug]);
    return id === ZERO32 ? null : id;
  }
  async getRepo(id: string): Promise<Repo> {
    const [r, slug] = await Promise.all([this.reg<Record<string, unknown>>('getRepo', [id]), this.reg<string>('slugOf', [id])]);
    const rel = Number(r.relation as bigint);
    return {
      id, slug,
      owner: r.owner as string, pendingOwner: r.pendingOwner as string, maintainer: r.maintainer as string,
      roleEpoch: r.roleEpoch as bigint, createdAt: r.createdAt as bigint, commitCount: r.commitCount as bigint,
      relation: RELATIONS[rel] ?? 'UNKNOWN', baseRepoId: r.baseRepoId as string, headCommitHash: r.headCommitHash as string,
    };
  }
  async headOf(id: string): Promise<string> { return this.reg<string>('headOf', [id]); }
  async getCommit(hash: string): Promise<Commit> {
    const key = `commit:${this.settings.registry}:${lower(hash)}`;
    const hit = (await this.kv.get(key)) as Commit | undefined;
    if (hit) return hit;
    const c = await this.reg<Commit>('getCommit', [hash]);
    if (c.commitHash === ZERO32) throw new Error(`Commit ${hash} not found`);
    await this.kv.set(key, c);
    return c;
  }
  async repoOfCommit(hash: string): Promise<string> { return this.reg<string>('repoOfCommit', [hash]); }
  async repoExists(id: string): Promise<boolean> { return this.reg<boolean>('repoExists', [id]); }
  async commitExists(hash: string): Promise<boolean> { return this.reg<boolean>('commitExists', [hash]); }
  async commitHashesPage(id: string, offset: number, limit: number): Promise<string[]> { return this.reg<string[]>('commitHashesPage', [id, BigInt(offset), BigInt(limit)]); }
  async derivativesPage(id: string, offset: number, limit: number): Promise<string[]> { return this.reg<string[]>('derivativesPage', [id, BigInt(offset), BigInt(limit)]); }
  async derivativeCount(id: string): Promise<bigint> { return this.reg<bigint>('derivativeCount', [id]); }

  /** Resolve a pasted value: a slug, a repoId or a commitHash. */
  async lookup(input: string): Promise<{ repoId: string; commit?: string } | null> {
    const q = input.trim();
    if (isHash32(q)) {
      if (await this.repoExists(q)) return { repoId: q };
      if (await this.commitExists(q)) return { repoId: await this.repoOfCommit(q), commit: q };
      return null;
    }
    if (!q) return null;
    const id = await this.repoIdOf(q);
    return id ? { repoId: id } : null;
  }

  async summary(id: string): Promise<RepoSummary> {
    const repo = await this.getRepo(id);
    const headHash = await this.headOf(id);
    if (headHash === ZERO32) return { repo, head: null, manifest: null };
    const head = await this.getCommit(headHash);
    return { repo, head, manifest: await this.manifestState(head.manifestCID) };
  }
  async manifestState(cid: string): Promise<ManifestState> {
    try { return { status: 'ok', manifest: await this.loadManifest(cid), cid }; } catch (e) { return { status: 'error', error: (e as Error).message, cid }; }
  }

  async fetchVerified(refText: string, maxBytes = MAX_MANIFEST_BYTES): Promise<{ bytes: Uint8Array; ref: ContentRef }> {
    const ref = parseContentRef(refText);
    const key = `content:${ref.kind}:${ref.text}`;
    const hit = (await this.kv.get(key)) as Uint8Array | undefined;
    if (hit && hit.length <= maxBytes) return { bytes: hit, ref };
    let bytes: Uint8Array;
    if (ref.kind === 'ipfs') {
      const gw = trimSlash(this.settings.ipfsGateway);
      bytes = await fetchVerifiedIpfs(ref.cid, async (c) => {
        const res = await this.http(`${gw}/ipfs/${c.text}?format=raw`, { headers: { accept: 'application/vnd.ipld.raw' } });
        if (!res.ok) throw new Error(`gateway HTTP ${res.status} for ${c.text}`);
        return readLimited(res, maxBytes + 64 * 1024);
      }, digestSha256, maxBytes);
    } else {
      const gw = trimSlash(this.settings.arweaveGateway);
      const txRes = await this.http(`${gw}/tx/${ref.id}`);
      if (!txRes.ok) throw new Error(`Arweave gateway HTTP ${txRes.status}`);
      const tx = (await txRes.json()) as ArweaveTx;
      if (Number(tx.data_size) > maxBytes) throw new Error(`content exceeds ${maxBytes} bytes`);
      const dataRes = await this.http(`${gw}/${ref.id}`);
      if (!dataRes.ok) throw new Error(`Arweave gateway HTTP ${dataRes.status}`);
      bytes = await readLimited(dataRes, maxBytes);
      await verifyArweave(ref.id, tx, bytes, digest, rsaPssVerify);
    }
    await this.kv.set(key, bytes);
    return { bytes, ref };
  }
  async loadManifest(cid: string): Promise<Manifest> {
    const { bytes } = await this.fetchVerified(cid, MAX_MANIFEST_BYTES);
    const v = parseManifestBytes(bytes);
    if (!v.ok) throw new Error(`Manifest rejected: ${v.errors.slice(0, 3).join('; ')}`);
    return v.manifest;
  }
  async loadReadme(m: Manifest): Promise<string> {
    const { bytes } = await this.fetchVerified(m.readme.uri, MAX_MANIFEST_BYTES);
    const got = bytesToHex(sha256(bytes)).slice(2);
    if (got !== normalizeSha(m.readme.sha256)) throw new Error(`README sha256 ${got} does not match manifest ${normalizeSha(m.readme.sha256)}`);
    return new TextDecoder().decode(bytes);
  }

  /** Claims for one commit. Refuses to show anything unless the commit belongs to repoId. */
  async claims(repoId: string, commit: string): Promise<ClaimGroup[]> {
    if (!isHash32(commit)) throw new Error('Commit must be a 0x-prefixed 32-byte hash.');
    const owner = await this.repoOfCommit(commit);
    if (lower(owner) !== lower(repoId)) throw new CommitMismatchError(commit, repoId, owner);
    const [ac, bc] = await Promise.all([this.rep<bigint>('attestationCountOf', [commit]), this.rep<bigint>('benchmarkCountOf', [commit])]);
    const cap = (n: bigint) => Math.min(Number(n), 200);
    const attestations = await Promise.all(Array.from({ length: cap(ac) }, async (_, i) => {
      const id = await this.rep<bigint>('attestationIdAt', [commit, BigInt(i)]);
      return { id, ...(await this.rep<Omit<Attestation, 'id'>>('getAttestation', [id])) } as Attestation;
    }));
    const benchmarks = await Promise.all(Array.from({ length: cap(bc) }, async (_, i) => {
      const id = await this.rep<bigint>('benchmarkIdAt', [commit, BigInt(i)]);
      const b = await this.rep<Record<string, unknown>>('getBenchmark', [id]);
      return { id, ...b, valueDecimals: Number(b.valueDecimals as bigint) } as Benchmark;
    }));
    const groups = new Map<string, ClaimGroup>();
    const g = (r: string) => { const k = lower(r); if (!groups.has(k)) groups.set(k, { registry: k, attestations: [], benchmarks: [] }); return groups.get(k) as ClaimGroup; };
    for (const a of attestations) if (lower(a.commitHash) === lower(commit)) g(a.identityRegistry).attestations.push(a);
    for (const b of benchmarks) if (lower(b.commitHash) === lower(commit)) g(b.identityRegistry).benchmarks.push(b);
    return [...groups.values()];
  }

  async staking(): Promise<StakingInfo> {
    const [owner, pendingOwner, treasury, disputeResolver, disputeThreshold, modelRegistry, count] = await Promise.all([
      this.stk<string>('owner'), this.stk<string>('pendingOwner'), this.stk<string>('treasury'), this.stk<string>('disputeResolver'),
      this.stk<bigint>('disputeThreshold'), this.stk<string>('modelRegistry'), this.stk<bigint>('supportedStablecoinCount'),
    ]);
    const tokens = await Promise.all(Array.from({ length: Math.min(Number(count), 50) }, async (_, i) => {
      const address = await this.stk<string>('supportedStablecoinAt', [BigInt(i)]);
      const [decimals, minStake] = await Promise.all([
        this.stk<bigint>('stablecoinDecimals', [address]).then(Number).catch(() => null),
        this.stk<bigint>('minStakeFor', [address]).catch(() => null),
      ]);
      return { address, decimals, minStake };
    }));
    return { owner, pendingOwner, treasury, disputeResolver, disputeThreshold, modelRegistry, tokens };
  }
}

async function readLimited(res: Response, max: number): Promise<Uint8Array> {
  const len = Number(res.headers?.get?.('content-length') ?? NaN);
  if (Number.isFinite(len) && len > max) throw new Error(`content exceeds ${max} bytes`);
  if (!res.body) {
    const b = new Uint8Array(await res.arrayBuffer());
    if (b.length > max) throw new Error(`content exceeds ${max} bytes`);
    return b;
  }
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > max) { await reader.cancel(); throw new Error(`content exceeds ${max} bytes`); }
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
async function digest(alg: 'SHA-256' | 'SHA-384', b: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest(alg, b as BufferSource));
}
const digestSha256 = (b: Uint8Array) => digest('SHA-256', b);
async function rsaPssVerify(n: Uint8Array, sig: Uint8Array, msg: Uint8Array): Promise<boolean> {
  const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: b64urlEncode(n), e: 'AQAB', ext: true }, { name: 'RSA-PSS', hash: 'SHA-256' }, false, ['verify']);
  return crypto.subtle.verify({ name: 'RSA-PSS', saltLength: 32 }, key, sig as BufferSource, msg as BufferSource);
}
