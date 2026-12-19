import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { keccak256 } from '../src/lib/keccak.ts';
import { Sha256, sha256 } from '../src/lib/sha256.ts';
import { bytesToHex, b64urlEncode, b64urlDecode, concatBytes, hexToBytes, utf8 } from '../src/lib/bytes.ts';
import { decodeResult, encodeCall, encodeTuple, decodeTuple, selector, signature } from '../src/lib/abi.ts';
import { ModelRegistryAbi } from '../src/abi/ModelRegistry.ts';
import { AgentReputationAdapterAbi } from '../src/abi/AgentReputationAdapter.ts';
import { arweaveDataRoot, deepHash, fetchVerifiedIpfs, parseCid, parseContentRef, varint, verifyArweave, CODEC_DAG_PB } from '../src/lib/cid.ts';
import type { ArweaveTx, Cid } from '../src/lib/cid.ts';
import { magnetFor, parseManifestBytes, validateManifest, isKnownSource, MAX_MANIFEST_BYTES, SOURCE_TYPES } from '../src/lib/manifest.ts';
import type { Build } from '../src/lib/manifest.ts';
import { loadSettings, validateSettings, DEFAULTS } from '../src/lib/settings.ts';
import { parseHash } from '../src/router.ts';
import { manifestJson, rawCid, h32, addr } from './fixtures.ts';

const fn = (abi: typeof ModelRegistryAbi, name: string) => abi.find((f) => f.name === name)!;

test('keccak256 and sha256 match known vectors', () => {
  assert.equal(bytesToHex(keccak256(new Uint8Array())), '0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');
  assert.equal(bytesToHex(keccak256(utf8('transfer(address,uint256)'))).slice(0, 10), '0xa9059cbb');
  const big = new Uint8Array(200_003).map((_, i) => i * 31);
  const inc = new Sha256();
  for (let o = 0; o < big.length; o += 7919) inc.update(big.subarray(o, o + 7919));
  assert.equal(bytesToHex(inc.digest()).slice(2), createHash('sha256').update(big).digest('hex'));
  assert.equal(bytesToHex(sha256(utf8('abc'))).slice(2), createHash('sha256').update('abc').digest('hex'));
});

test('ABI signatures and selectors are canonical', () => {
  assert.equal(signature(fn(ModelRegistryAbi, 'repoIdsPage')), 'repoIdsPage(uint256,uint256)');
  assert.equal(signature(fn(ModelRegistryAbi, 'repoIdOf')), 'repoIdOf(string)');
  assert.equal(selector(fn(ModelRegistryAbi, 'repoCount')), bytesToHex(keccak256(utf8('repoCount()'))).slice(0, 10));
  assert.ok(!ModelRegistryAbi.some((f) => f.stateMutability !== 'view'), 'only view functions are bundled');
});

test('ABI decodes getRepo tuple, getCommit dynamic tuple, bytes32[] and int128', () => {
  const getRepo = fn(ModelRegistryAbi, 'getRepo');
  const repoOut = encodeTuple(getRepo.outputs, [[addr(1), addr(2), addr(3), 4n, 5n, 6n, 3n, h32(7), h32(8)]]);
  const r = decodeResult(getRepo, bytesToHex(repoOut)) as Record<string, unknown>;
  assert.deepEqual(r, { owner: addr(1), pendingOwner: addr(2), maintainer: addr(3), roleEpoch: 4n, createdAt: 5n, commitCount: 6n, relation: 3n, baseRepoId: h32(7), headCommitHash: h32(8) });
  const getCommit = fn(ModelRegistryAbi, 'getCommit');
  const cOut = encodeTuple(getCommit.outputs, [[h32(1), h32(0), h32(2), 0n, 9n, addr(5), 'bafkreiabc', 'ar://changelog']]);
  const c = decodeResult(getCommit, bytesToHex(cOut)) as Record<string, unknown>;
  assert.equal(c.manifestCID, 'bafkreiabc');
  assert.equal(c.changelogURI, 'ar://changelog');
  const page = fn(ModelRegistryAbi, 'commitHashesPage');
  assert.deepEqual(decodeResult(page, bytesToHex(encodeTuple(page.outputs, [[h32(1), h32(2)]]))), [h32(1), h32(2)]);
  const gb = fn(AgentReputationAdapterAbi, 'getBenchmark');
  const bOut = encodeTuple(gb.outputs, [[addr(1), addr(2), 3n, 4n, addr(5), h32(6), -42n, 2n, 0n, 1n, h32(7), 'mmlu', '']]);
  assert.equal((decodeResult(gb, bytesToHex(bOut)) as Record<string, unknown>).value, -42n);
  // calldata round trip for a string argument
  const call = encodeCall(fn(ModelRegistryAbi, 'repoIdOf'), ['acme/model']);
  assert.deepEqual(decodeTuple(fn(ModelRegistryAbi, 'repoIdOf').inputs, hexToBytes(call.slice(10)), 0), ['acme/model']);
  assert.throws(() => decodeResult(getCommit, '0x1234'), /too short/);
});

test('CID parsing accepts immutable references only', () => {
  const cid = rawCid(utf8('hi'));
  assert.equal(parseCid(cid).codec, 0x55);
  assert.equal(parseContentRef(`ipfs://${cid}`).kind, 'ipfs');
  assert.equal(parseContentRef('QmUNLLsPACCz1vLxQVkXqqLX5R1X345qqfHbsf67hvA3Nn').kind, 'ipfs');
  assert.equal(parseContentRef('ar://' + 'a'.repeat(43)).kind, 'arweave');
  assert.equal(parseContentRef('B'.repeat(43)).kind, 'arweave');
  assert.throws(() => parseContentRef('https://example.org/manifest.json'), /mutable/);
  assert.throws(() => parseContentRef('ipns://k51qzi5uqu5d'), /mutable/);
  assert.throws(() => parseContentRef(`ipfs://${cid}/readme.md`), /paths/);
  assert.throws(() => parseContentRef('Qm123'), /not an IPFS CID/);
});

const subtleHash = async (b: Uint8Array) => new Uint8Array(await webcrypto.subtle.digest('SHA-256', b));
test('IPFS retrieval verifies raw blocks and rejects tampering or oversize', async () => {
  const data = utf8('{"schema":"x"}');
  const cid = parseCid(rawCid(data));
  assert.deepEqual(await fetchVerifiedIpfs(cid, async () => data, subtleHash, 1024), data);
  await assert.rejects(fetchVerifiedIpfs(cid, async () => utf8('{"schema":"y"}'), subtleHash, 1024), /hash mismatch/);
  const huge = new Uint8Array(MAX_MANIFEST_BYTES + 1);
  await assert.rejects(fetchVerifiedIpfs(parseCid(rawCid(huge)), async () => huge, subtleHash, MAX_MANIFEST_BYTES), /exceeds/);
});

test('IPFS retrieval reassembles a dag-pb UnixFS file from verified leaves', async () => {
  const a = utf8('hello '), b = utf8('world');
  const leafA = parseCid(rawCid(a)), leafB = parseCid(rawCid(b));
  const pb = (field: number, bytes: Uint8Array) => concatBytes(new Uint8Array([(field << 3) | 2]), varint(bytes.length), bytes);
  const unixfs = concatBytes(new Uint8Array([0x08, 0x02, 0x18]), varint(11), new Uint8Array([0x20]), varint(6), new Uint8Array([0x20]), varint(5));
  const node = concatBytes(pb(2, pb(1, leafA.bytes)), pb(2, pb(1, leafB.bytes)), pb(1, unixfs));
  const digest = sha256(node);
  const rootBytes = new Uint8Array([0x01, CODEC_DAG_PB, 0x12, 0x20, ...digest]);
  const root: Cid = { version: 1, codec: CODEC_DAG_PB, digest, bytes: rootBytes, text: 'root' };
  const store = new Map<string, Uint8Array>([['root', node], [leafA.text, a], [leafB.text, b]]);
  const out = await fetchVerifiedIpfs(root, async (c) => store.get(c.text)!, subtleHash, 1024);
  assert.equal(new TextDecoder().decode(out), 'hello world');
  store.set(leafB.text, utf8('w0rld'));
  await assert.rejects(fetchVerifiedIpfs(root, async (c) => store.get(c.text)!, subtleHash, 1024), /hash mismatch/);
});

test('Arweave retrieval verifies ID, RSA-PSS signature and data_root', async () => {
  const digest = async (alg: 'SHA-256' | 'SHA-384', b: Uint8Array) => new Uint8Array(await webcrypto.subtle.digest(alg, b));
  const kp = await webcrypto.subtle.generateKey({ name: 'RSA-PSS', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const jwk = await webcrypto.subtle.exportKey('jwk', kp.publicKey);
  const data = utf8(JSON.stringify(manifestJson()));
  const tx: ArweaveTx = { format: 2, id: '', owner: jwk.n!, target: '', quantity: '0', reward: '100', last_tx: b64urlEncode(new Uint8Array(32)), tags: [{ name: b64urlEncode(utf8('Content-Type')), value: b64urlEncode(utf8('application/json')) }], data_size: String(data.length), data_root: b64urlEncode(await arweaveDataRoot(data, digest)), signature: '' };
  const msg = await deepHash([utf8('2'), b64urlDecode(tx.owner), b64urlDecode(tx.target), utf8(tx.quantity), utf8(tx.reward), b64urlDecode(tx.last_tx), tx.tags.map((t) => [b64urlDecode(t.name), b64urlDecode(t.value)]), utf8(tx.data_size), b64urlDecode(tx.data_root)], digest);
  const sig = new Uint8Array(await webcrypto.subtle.sign({ name: 'RSA-PSS', saltLength: 32 }, kp.privateKey, msg));
  tx.signature = b64urlEncode(sig);
  tx.id = b64urlEncode(await digest('SHA-256', sig));
  const rsa = async (n: Uint8Array, s: Uint8Array, m: Uint8Array) => {
    const key = await webcrypto.subtle.importKey('jwk', { kty: 'RSA', n: b64urlEncode(n), e: 'AQAB' }, { name: 'RSA-PSS', hash: 'SHA-256' }, false, ['verify']);
    return webcrypto.subtle.verify({ name: 'RSA-PSS', saltLength: 32 }, key, s, m);
  };
  await verifyArweave(tx.id, tx, data, digest, rsa);
  await assert.rejects(verifyArweave(tx.id, tx, utf8('tampered'), digest, rsa), /size|data_root/);
  await assert.rejects(verifyArweave(tx.id, { ...tx, data_root: b64urlEncode(new Uint8Array(32)) }, data, digest, rsa), /signature/);
  await assert.rejects(verifyArweave('x'.repeat(43), tx, data, digest, rsa), /different transaction/);
});

test('manifest validator mirrors modelhub.manifest/1', () => {
  const ok = validateManifest(manifestJson());
  assert.equal(ok.ok, true);
  assert.equal(validateManifest(manifestJson({ hardware: { minRamGb: 1, minVramGb: null, accelerators: [], notes: '' } })).ok, true);
  const wrong = validateManifest({ ...manifestJson(), schema: 'modelhub.manifest/2' });
  assert.equal(wrong.ok, false);
  assert.match((wrong as { errors: string[] }).errors[0], /schema/);
  assert.equal(validateManifest(manifestJson({ mergeParents: ['not-a-hash'] })).ok, false);
  assert.equal(validateManifest(manifestJson({ readme: { uri: 'x', sha256: 'zz' } })).ok, false);
  assert.equal(validateManifest(manifestJson({ links: [{ rel: 'x' }] })).ok, false);
  const big = new Uint8Array(MAX_MANIFEST_BYTES + 1).fill(32);
  assert.match((parseManifestBytes(big) as { errors: string[] }).errors[0], /1 MiB/);
  assert.equal(parseManifestBytes(utf8('{not json')).ok, false);
  assert.deepEqual([...SOURCE_TYPES], ['bittorrent-v1', 'bittorrent-v2', 'ipfs', 'arweave', 'filecoin', 'sia', 'swarm', 'walrus', 'https']);
  assert.equal(isKnownSource('gopher'), false);
  const b = (manifestJson().builds as Build[])[0];
  assert.equal(magnetFor(b), `magnet:?xt=urn:btih:${'a'.repeat(40)}&dn=q4`);
  assert.equal(magnetFor({ ...b, bittorrent: { infoHashV2: 'b'.repeat(64) } }), `magnet:?xt=urn:btmh:1220${'b'.repeat(64)}&dn=q4`);
});

test('settings overrides validate and fall back per field', () => {
  assert.deepEqual(validateSettings(DEFAULTS), []);
  const s = loadSettings('?rpc=https://rpc.example/x&registry=0x' + '1'.repeat(40) + '&staking=nope');
  assert.equal(s.rpcUrl, 'https://rpc.example/x');
  assert.equal(s.registry, '0x' + '1'.repeat(40));
  assert.equal(s.staking, DEFAULTS.staking);
});

test('hash router parses paths and queries', () => {
  const r = parseHash(`#/repo/${h32(1)}/reputation?commit=${h32(2)}`);
  assert.deepEqual(r.path, ['repo', h32(1), 'reputation']);
  assert.equal(r.query.get('commit'), h32(2));
  assert.deepEqual(parseHash('').path, []);
});
