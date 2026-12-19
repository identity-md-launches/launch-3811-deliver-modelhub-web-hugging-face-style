import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Hub, CommitMismatchError } from '../src/lib/hub.ts';
import { memoryKV } from '../src/lib/cache.ts';
import type { KV } from '../src/lib/cache.ts';
import { DEFAULTS } from '../src/lib/settings.ts';
import { matches } from '../src/views/explorer.ts';
import { sourceLink, formatFixed } from '../src/views/repo.ts';
import { FROZEN_NOTICE } from '../src/views/other.ts';
import { makeWorld, mockRpc, mockGateway, h32, readmeText } from './fixtures.ts';

function setup() {
  const world = makeWorld();
  const rpc = mockRpc(world);
  const gw = mockGateway(world);
  const store = new Map<string, unknown>();
  const kv: KV = { async get(k) { return store.get(k); }, async set(k, v) { store.set(k, v); } };
  const hub = new Hub(DEFAULTS, kv, { rpcFetch: rpc.fetcher, http: gw.http as never });
  return { world, rpc, gw, hub, store };
}

test('explorer pages repos and verifies head manifests (mocked RPC + gateway)', async () => {
  const { hub, rpc, gw } = setup();
  assert.equal(await hub.repoCount(), 3n);
  const ids = await hub.repoIdsPage(0, 24);
  assert.deepEqual(ids, [h32(0xa1), h32(0xa2), h32(0xa3)]);
  const [a, b, bad] = await Promise.all(ids.map((id) => hub.summary(id)));
  assert.equal(a.repo.slug, 'acme/tiny-llama');
  assert.equal(a.repo.relation, 'BASE');
  assert.equal(b.repo.relation, 'ADAPTER');
  assert.equal(a.head?.commitHash, h32(0xc2));
  assert.equal(a.manifest?.status, 'ok');
  assert.equal(a.manifest?.manifest?.builds[0].format, 'gguf');
  assert.equal(bad.manifest?.status, 'error');
  assert.match(bad.manifest?.error ?? '', /schema/);
  assert.ok(rpc.methods.every((m) => m === 'eth_call'), 'only eth_call is used (no eth_getLogs)');
  assert.ok(gw.urls.every((u) => u.includes('?format=raw')), 'gateway is asked for raw verifiable blocks');
  // filters: relation, format, quantization and VRAM fit
  const all = [a, b, bad];
  const f = (o: Partial<{ relation: string; format: string; quantization: string; vram: string }>) => all.filter((s) => matches(s, { relation: '', format: '', quantization: '', vram: '', ...o })).map((s) => s.repo.slug);
  assert.deepEqual(f({ relation: 'ADAPTER' }), ['bob/tiny-llama-lora']);
  assert.deepEqual(f({ format: 'gguf' }), ['acme/tiny-llama']);
  assert.deepEqual(f({ quantization: 'Q4_K_M' }), ['acme/tiny-llama']);
  assert.deepEqual(f({ vram: '4' }), ['bob/tiny-llama-lora']);
  assert.deepEqual(f({ vram: '8' }), ['acme/tiny-llama', 'bob/tiny-llama-lora']);
});

test('lookup resolves slug, repoId and commitHash; unknown returns null', async () => {
  const { hub } = setup();
  assert.deepEqual(await hub.lookup('acme/tiny-llama'), { repoId: h32(0xa1) });
  assert.deepEqual(await hub.lookup(h32(0xa2)), { repoId: h32(0xa2) });
  assert.deepEqual(await hub.lookup(h32(0xc1)), { repoId: h32(0xa1), commit: h32(0xc1) });
  assert.equal(await hub.lookup('nobody/none'), null);
  assert.equal(await hub.lookup(h32(0xfff)), null);
});

test('README is shown only when its sha256 matches the manifest', async () => {
  const { hub, world } = setup();
  const s = await hub.summary(h32(0xa1));
  assert.equal(await hub.loadReadme(s.manifest!.manifest!), readmeText);
  const tampered = { ...s.manifest!.manifest!, readme: { ...s.manifest!.manifest!.readme, sha256: 'f'.repeat(64) } };
  await assert.rejects(hub.loadReadme(tampered), /does not match/);
  const httpReadme = { ...s.manifest!.manifest!, readme: { uri: 'https://example.org/README.md', sha256: 'f'.repeat(64) } };
  await assert.rejects(hub.loadReadme(httpReadme), /mutable/);
  assert.ok(world.blocks.size > 0);
});

test('reputation claims are grouped by registry address for a commit of this repo', async () => {
  const { hub, world } = setup();
  const groups = await hub.claims(h32(0xa1), h32(0xc2));
  assert.deepEqual(groups.map((g) => g.registry).sort(), [world.regA, world.regB].sort());
  const a = groups.find((g) => g.registry === world.regA)!;
  assert.equal(a.attestations.length, 1);
  assert.equal(a.benchmarks.length, 1);
  assert.equal(formatFixed(a.benchmarks[0].value, a.benchmarks[0].valueDecimals), '-12.34');
  assert.deepEqual(await hub.claims(h32(0xa1), h32(0xc1)), []);
});

test('?commit= from another repo, or unknown, is refused before any claim is read', async () => {
  const { hub, rpc } = setup();
  const before = rpc.methods.length;
  await assert.rejects(hub.claims(h32(0xa1), h32(0xd1)), (e: unknown) => e instanceof CommitMismatchError && /belongs to repo/.test((e as Error).message));
  await assert.rejects(hub.claims(h32(0xa2), h32(0xc2)), CommitMismatchError);
  await assert.rejects(hub.claims(h32(0xa1), h32(0x123)), /not recorded/);
  await assert.rejects(hub.claims(h32(0xa1), 'not-a-hash'), /32-byte/);
  // only repoOfCommit calls happened: one per mismatched request, zero attestation reads
  assert.equal(rpc.methods.length - before, 3);
});

test('staking view reads roles, threshold and supported tokens', async () => {
  const { hub } = setup();
  const s = await hub.staking();
  assert.equal(s.disputeThreshold, 3n);
  assert.equal(s.tokens.length, 1);
  assert.equal(s.tokens[0].decimals, 6);
  assert.equal(formatFixed(s.tokens[0].minStake!, 6), '1.000000');
  assert.equal(FROZEN_NOTICE, 'Frozen (v1 held): REL-01, same-commit voting, SS-02, SS-06');
});

test('commits are cached immutably; repo views are not', async () => {
  const { hub, store, rpc } = setup();
  await hub.getCommit(h32(0xc1));
  const n = rpc.methods.length;
  await hub.getCommit(h32(0xc1));
  assert.equal(rpc.methods.length, n, 'second getCommit served from cache');
  assert.ok([...store.keys()].some((k) => k.startsWith('commit:')));
  assert.ok(![...store.keys()].some((k) => k.startsWith('repo:')));
  assert.ok(memoryKV);
});

test('file sources: known types link out, unknown types are unverified mirrors', () => {
  const ipfs = sourceLink('https://gw.example/', 'https://ar.example', { type: 'ipfs', ref: 'bafkreiabc' });
  assert.equal(ipfs.href, 'https://gw.example/ipfs/bafkreiabc');
  assert.equal(sourceLink('', 'https://ar.example', { type: 'arweave', ref: 'ar://abc' }).href, 'https://ar.example/abc');
  const unk = sourceLink('', '', { type: 'gopher', ref: 'gopher://x' });
  assert.equal(unk.known, false);
  assert.equal(unk.href, null);
  assert.match(unk.label, /unverified mirror/);
  assert.equal(sourceLink('', '', { type: 'https', ref: 'http://insecure' }).href, null);
});
