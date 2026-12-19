// Data layer: view calls against ModelRegistry, AgentReputationAdapter and SecurityStaking,
// plus verified retrieval of manifests and READMEs. No logs, no writes, no wallet.
import { ModelRegistryAbi } from '../abi/ModelRegistry.js';
import { AgentReputationAdapterAbi } from '../abi/AgentReputationAdapter.js';
import { SecurityStakingAbi } from '../abi/SecurityStaking.js';
import { RpcClient } from './rpc.js';
                                          
                                              
import { trimSlash } from './settings.js';
                                     
                                                      
import { fetchVerifiedIpfs, parseContentRef, verifyArweave } from './cid.js';
                                              
import { MAX_MANIFEST_BYTES, normalizeSha, parseManifestBytes } from './manifest.js';
import { b64urlEncode, bytesToHex } from './bytes.js';
import { sha256 } from './sha256.js';

export const RELATIONS = ['BASE', 'FINETUNE', 'QUANTIZED', 'ADAPTER', 'MERGE']         ;
export const RELATION_LABELS                         = { BASE: 'Base model', FINETUNE: 'Fine-tune', QUANTIZED: 'Quantized', ADAPTER: 'Adapter', MERGE: 'Merge', UNKNOWN: 'Unknown relation' };
                                                              
export const ZERO32 = '0x' + '0'.repeat(64);
export const ZERO_ADDR = '0x' + '0'.repeat(40);
export const isHash32 = (s        )          => /^0x[0-9a-fA-F]{64}$/.test(s);

                                                                                                                                                                                                                                      
                                                                                                                                                                               
                                                                                                                                                                                                    
                                                                                                                                                                                                                                                                                                                           
                                                                                                           
                                                                                                
                                                                                                      
                                                                                                                                                                                                                                                 

export class CommitMismatchError extends Error {
  constructor(commit        , repoId        , actual        ) {
    super(actual === ZERO32 ? `Commit ${commit} is not recorded in this registry.` : `Commit ${commit} belongs to repo ${actual}, not ${repoId}. Its claims are not shown here.`);
    this.name = 'CommitMismatchError';
  }
}
const lower = (s        )         => s.toLowerCase();

export class Hub {
           rpc           ;
           settings          ;
          kv    ;
          http                                                                                 ;
  constructor(settings          , kv    , opts                                                                                                                   = {}) {
    this.settings = settings;
    this.kv = kv;
    this.rpc = new RpcClient(settings.rpcUrl, opts.rpcFetch);
    this.http = opts.http ?? ((u, i) => fetch(u, i));
  }
          reg   (name        , args            = [])             { return this.rpc.call   (this.settings.registry, ModelRegistryAbi, name, args); }
          rep   (name        , args            = [])             { return this.rpc.call   (this.settings.reputation, AgentReputationAdapterAbi, name, args); }
          stk   (name        , args            = [])             { return this.rpc.call   (this.settings.staking, SecurityStakingAbi, name, args); }

  async repoCount()                  { return this.reg        ('repoCount'); }
  async repoIdsPage(offset        , limit        )                    { return this.reg          ('repoIdsPage', [BigInt(offset), BigInt(limit)]); }
  async repoIdOf(slug        )                         {
    const id = await this.reg        ('repoIdOf', [slug]);
    return id === ZERO32 ? null : id;
  }
  async getRepo(id        )                {
    const [r, slug] = await Promise.all([this.reg                         ('getRepo', [id]), this.reg        ('slugOf', [id])]);
    const rel = Number(r.relation          );
    return {
      id, slug,
      owner: r.owner          , pendingOwner: r.pendingOwner          , maintainer: r.maintainer          ,
      roleEpoch: r.roleEpoch          , createdAt: r.createdAt          , commitCount: r.commitCount          ,
      relation: RELATIONS[rel] ?? 'UNKNOWN', baseRepoId: r.baseRepoId          , headCommitHash: r.headCommitHash          ,
    };
  }
  async headOf(id        )                  { return this.reg        ('headOf', [id]); }
  async getCommit(hash        )                  {
    const key = `commit:${this.settings.registry}:${lower(hash)}`;
    const hit = (await this.kv.get(key))                      ;
    if (hit) return hit;
    const c = await this.reg        ('getCommit', [hash]);
    if (c.commitHash === ZERO32) throw new Error(`Commit ${hash} not found`);
    await this.kv.set(key, c);
    return c;
  }
  async repoOfCommit(hash        )                  { return this.reg        ('repoOfCommit', [hash]); }
  async repoExists(id        )                   { return this.reg         ('repoExists', [id]); }
  async commitExists(hash        )                   { return this.reg         ('commitExists', [hash]); }
  async commitHashesPage(id        , offset        , limit        )                    { return this.reg          ('commitHashesPage', [id, BigInt(offset), BigInt(limit)]); }
  async derivativesPage(id        , offset        , limit        )                    { return this.reg          ('derivativesPage', [id, BigInt(offset), BigInt(limit)]); }
  async derivativeCount(id        )                  { return this.reg        ('derivativeCount', [id]); }

  /** Resolve a pasted value: a slug, a repoId or a commitHash. */
  async lookup(input        )                                                      {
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

  async summary(id        )                       {
    const repo = await this.getRepo(id);
    const headHash = await this.headOf(id);
    if (headHash === ZERO32) return { repo, head: null, manifest: null };
    const head = await this.getCommit(headHash);
    return { repo, head, manifest: await this.manifestState(head.manifestCID) };
  }
  async manifestState(cid        )                         {
    try { return { status: 'ok', manifest: await this.loadManifest(cid), cid }; } catch (e) { return { status: 'error', error: (e         ).message, cid }; }
  }

  async fetchVerified(refText        , maxBytes = MAX_MANIFEST_BYTES)                                                  {
    const ref = parseContentRef(refText);
    const key = `content:${ref.kind}:${ref.text}`;
    const hit = (await this.kv.get(key))                          ;
    if (hit && hit.length <= maxBytes) return { bytes: hit, ref };
    let bytes            ;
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
      const tx = (await txRes.json())             ;
      if (Number(tx.data_size) > maxBytes) throw new Error(`content exceeds ${maxBytes} bytes`);
      const dataRes = await this.http(`${gw}/${ref.id}`);
      if (!dataRes.ok) throw new Error(`Arweave gateway HTTP ${dataRes.status}`);
      bytes = await readLimited(dataRes, maxBytes);
      await verifyArweave(ref.id, tx, bytes, digest, rsaPssVerify);
    }
    await this.kv.set(key, bytes);
    return { bytes, ref };
  }
  async loadManifest(cid        )                    {
    const { bytes } = await this.fetchVerified(cid, MAX_MANIFEST_BYTES);
    const v = parseManifestBytes(bytes);
    if (!v.ok) throw new Error(`Manifest rejected: ${v.errors.slice(0, 3).join('; ')}`);
    return v.manifest;
  }
  async loadReadme(m          )                  {
    const { bytes } = await this.fetchVerified(m.readme.uri, MAX_MANIFEST_BYTES);
    const got = bytesToHex(sha256(bytes)).slice(2);
    if (got !== normalizeSha(m.readme.sha256)) throw new Error(`README sha256 ${got} does not match manifest ${normalizeSha(m.readme.sha256)}`);
    return new TextDecoder().decode(bytes);
  }

  /** Claims for one commit. Refuses to show anything unless the commit belongs to repoId. */
  async claims(repoId        , commit        )                        {
    if (!isHash32(commit)) throw new Error('Commit must be a 0x-prefixed 32-byte hash.');
    const owner = await this.repoOfCommit(commit);
    if (lower(owner) !== lower(repoId)) throw new CommitMismatchError(commit, repoId, owner);
    const [ac, bc] = await Promise.all([this.rep        ('attestationCountOf', [commit]), this.rep        ('benchmarkCountOf', [commit])]);
    const cap = (n        ) => Math.min(Number(n), 200);
    const attestations = await Promise.all(Array.from({ length: cap(ac) }, async (_, i) => {
      const id = await this.rep        ('attestationIdAt', [commit, BigInt(i)]);
      return { id, ...(await this.rep                         ('getAttestation', [id])) }               ;
    }));
    const benchmarks = await Promise.all(Array.from({ length: cap(bc) }, async (_, i) => {
      const id = await this.rep        ('benchmarkIdAt', [commit, BigInt(i)]);
      const b = await this.rep                         ('getBenchmark', [id]);
      return { id, ...b, valueDecimals: Number(b.valueDecimals          ) }             ;
    }));
    const groups = new Map                    ();
    const g = (r        ) => { const k = lower(r); if (!groups.has(k)) groups.set(k, { registry: k, attestations: [], benchmarks: [] }); return groups.get(k)              ; };
    for (const a of attestations) if (lower(a.commitHash) === lower(commit)) g(a.identityRegistry).attestations.push(a);
    for (const b of benchmarks) if (lower(b.commitHash) === lower(commit)) g(b.identityRegistry).benchmarks.push(b);
    return [...groups.values()];
  }

  async staking()                       {
    const [owner, pendingOwner, treasury, disputeResolver, disputeThreshold, modelRegistry, count] = await Promise.all([
      this.stk        ('owner'), this.stk        ('pendingOwner'), this.stk        ('treasury'), this.stk        ('disputeResolver'),
      this.stk        ('disputeThreshold'), this.stk        ('modelRegistry'), this.stk        ('supportedStablecoinCount'),
    ]);
    const tokens = await Promise.all(Array.from({ length: Math.min(Number(count), 50) }, async (_, i) => {
      const address = await this.stk        ('supportedStablecoinAt', [BigInt(i)]);
      const [decimals, minStake] = await Promise.all([
        this.stk        ('stablecoinDecimals', [address]).then(Number).catch(() => null),
        this.stk        ('minStakeFor', [address]).catch(() => null),
      ]);
      return { address, decimals, minStake };
    }));
    return { owner, pendingOwner, treasury, disputeResolver, disputeThreshold, modelRegistry, tokens };
  }
}

async function readLimited(res          , max        )                      {
  const len = Number(res.headers?.get?.('content-length') ?? NaN);
  if (Number.isFinite(len) && len > max) throw new Error(`content exceeds ${max} bytes`);
  if (!res.body) {
    const b = new Uint8Array(await res.arrayBuffer());
    if (b.length > max) throw new Error(`content exceeds ${max} bytes`);
    return b;
  }
  const reader = res.body.getReader();
  const parts               = [];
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
async function digest(alg                       , b            )                      {
  return new Uint8Array(await crypto.subtle.digest(alg, b                ));
}
const digestSha256 = (b            ) => digest('SHA-256', b);
async function rsaPssVerify(n            , sig            , msg            )                   {
  const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: b64urlEncode(n), e: 'AQAB', ext: true }, { name: 'RSA-PSS', hash: 'SHA-256' }, false, ['verify']);
  return crypto.subtle.verify({ name: 'RSA-PSS', saltLength: 32 }, key, sig                , msg                );
}


//# sourceURL=lib/hub.ts