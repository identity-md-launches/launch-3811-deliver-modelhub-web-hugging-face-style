// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createWriter, blockLength, headerLength, type Block } from '@ipld/car/buffer-writer';
import * as pb from '@ipld/dag-pb';
import { UnixFS } from 'ipfs-unixfs';
import { CID } from 'multiformats/cid';
import { sha256, sha512 } from 'multiformats/hashes/sha2';
import { fetchVerifiedIpfsFile, IpfsVerifyError, parseIpfsCid, verifyCar } from './index';

const encode = (s: string) => new TextEncoder().encode(s);
const MiB = 1024 * 1024;

// The locked CAR writer uses narrower ArrayBuffer CID types. Fixture
// digests are allocated by sha256, never backed by SharedArrayBuffer.
async function block(bytes: Uint8Array, code = 0x55): Promise<Block> {
  return { bytes, cid: CID.createV1(code, await sha256.digest(bytes)) as Block['cid'] };
}

function file(prefix: string, children: Block[], sizes: number[]) {
  const fs = new UnixFS({ type: 'file', data: encode(prefix), blockSizes: sizes.map(BigInt) });
  return block(pb.encode({ Data: fs.marshal(), Links: children.map(({ cid }) => ({ Hash: cid })) }), pb.code);
}

function car(blocks: Block[], root = blocks[0].cid) {
  const roots = [root];
  const size = headerLength({ roots }) + blocks.reduce((sum, b) => sum + blockLength(b), 0);
  const writer = createWriter(new ArrayBuffer(size), { roots });
  blocks.forEach(b => writer.write(b));
  return writer.close();
}

const a = await block(encode('abc'));
const b = await block(encode('xy'));
const parent = await file('!', [b, a], [2, 3]);
const v0 = parent.cid.toV0();
const id = a.cid.toString();
const limit = { maxBytes: 6 };
const gatewayUrl = 'https://gateway.test/';
const mime = 'application/vnd.ipld.car';
const options = { ...limit, gatewayUrl, cid: a.cid };

describe('parseIpfsCid', () => {
  it.each([v0, a.cid, parent.cid])('accepts bare and URI forms of %s', cid => {
    expect(parseIpfsCid(cid.toString()).equals(cid)).toBe(true);
    expect(parseIpfsCid('ipfs://' + cid).equals(cid)).toBe(true);
  });

  it.each(['', 'ipfs://', 'garbage', 'ipns://' + id, '/ipfs/' + id, id + '/file',
    'ipfs://' + id + '/', id + '?x', 'ipfs://' + id + '#x', gatewayUrl + 'ipfs/' + id,
    ' ' + id, id + '\n', 'IPFS://' + id])('rejects %j', input => {
    expect(() => parseIpfsCid(input)).toThrowError(expect.objectContaining({ code: 'INVALID_IDENTIFIER' }));
  });

  it('refuses other codecs and hashes', async () => {
    for (const cid of [CID.createV1(0x71, a.cid.multihash), CID.createV1(0x55, await sha512.digest(a.bytes))]) {
      expect(() => parseIpfsCid(cid.toString())).toThrowError(expect.objectContaining({ code: 'UNSUPPORTED_CID' }));
    }
  });
});

describe('verifyCar', () => {
  it('returns raw bytes at the limit despite a different header root', async () => {
    expect(await verifyCar(car([a], b.cid), id, { maxBytes: 3 })).toEqual(a.bytes);
  });
  it('walks a v0 root in link order with inline data and unordered blocks', async () => {
    expect(await verifyCar(car([a, { ...parent, cid: v0 }, b]), v0, limit)).toEqual(encode('!xyabc'));
  });
  it('replays shared subtrees and accepts identical duplicates', async () => {
    const top = await file('', [parent, parent], [6, 6]);
    expect(await verifyCar(car([top, parent, b, a, a]), top.cid, { maxBytes: 12 })).toEqual(encode('!xyabc!xyabc'));
  });
  it('bounds repeated empty subtrees', async () => {
    const blocks = [await block(new Uint8Array())];
    for (let i = 0; i < 32; i++) blocks.unshift(await file('', [blocks[0], blocks[0]], [0, 0]));
    expect(await verifyCar(car(blocks), blocks[0].cid, { maxBytes: 0 })).toHaveLength(0);
  });
  const tampered = { ...a, bytes: encode('abd') };
  it.each([
    ['leaf', [parent, tampered, b]],
    ['conflicting duplicate', [parent, b, a, tampered]],
    ['unreachable block', [parent, a, b, { ...b, bytes: a.bytes }]],
  ] as const)('checks the hash of a %s', async (_, blocks) => {
    await expect(verifyCar(car([...blocks]), parent.cid, limit)).rejects.toMatchObject({ code: 'BLOCK_HASH_MISMATCH' });
  });
  it('distinguishes missing root and child', async () => {
    await expect(verifyCar(car([a], parent.cid), parent.cid, limit)).rejects.toMatchObject({ code: 'MISSING_ROOT' });
    await expect(verifyCar(car([parent, b]), parent.cid, limit)).rejects.toMatchObject({ code: 'MISSING_LINK' });
  });
  it('rejects truncated framing', async () => {
    await expect(verifyCar(car([a]).slice(0, -1), id, limit)).rejects.toMatchObject({ code: 'INCOMPLETE_CAR' });
  });
  it.each(['directory', 'hamt-sharded-directory', 'symlink', 'raw'] as const)('rejects UnixFS %s', async type => {
    const root = await block(pb.encode({ Links: [], Data: new UnixFS({ type }).marshal() }), pb.code);
    await expect(verifyCar(car([root]), root.cid, limit)).rejects.toMatchObject({ code: 'UNIXFS_INVALID' });
  });
  it.each([[], [2], [3, 0]])('rejects incorrect blocksizes case %#', async (...sizes) => {
    const root = await file('', [a], sizes);
    await expect(verifyCar(car([root, a]), root.cid, limit)).rejects.toMatchObject({ code: 'UNIXFS_INVALID' });
  });
  it('checks required type and declared size', async () => {
    for (const fields of [[24, 0], [8, 2, 24, 1]]) {
      const root = await block(pb.encode({ Links: [], Data: Uint8Array.from(fields) }), pb.code);
      await expect(verifyCar(car([root]), root.cid, limit)).rejects.toMatchObject({ code: 'UNIXFS_INVALID' });
    }
  });
});

function stream(chunks: Uint8Array[], open = false, type = mime, status = 200) {
  const cancel = vi.fn();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      chunks.forEach(chunk => controller.enqueue(chunk));
      if (!open) controller.close();
    }, cancel,
  });
  const fetch = vi.fn(async () => new Response(body, {
    status, headers: { 'Content-Type': type, 'Content-Length': '1' },
  }));
  return { fetch, cancel };
}

describe('fetchVerifiedIpfsFile', () => {
  it.each(['', 'ipfs', 'ipfs/'])('requests a CAR from base ending in %j', async suffix => {
    const { fetch } = stream(Array.from(car([a]), v => Uint8Array.of(v)), false, mime + '; version=1');
    expect(await fetchVerifiedIpfsFile({ ...options, gatewayUrl: gatewayUrl + suffix, fetch })).toEqual(a.bytes);
    expect(fetch).toHaveBeenCalledWith(gatewayUrl + 'ipfs/' + id + '?format=car', {
      method: 'GET', redirect: 'error', signal: expect.anything(),
      headers: { Accept: mime + '; version=1; order=dfs; dups=y' },
    });
  });
  it.each([
    [206, mime, 'HTTP_ERROR'], [200, mime + 'x', 'CONTENT_TYPE'],
  ] as const)('rejects %s %s', async (status, type, code) => {
    const { fetch, cancel } = stream([], true, type, status);
    await expect(fetchVerifiedIpfsFile({ ...options, fetch })).rejects.toMatchObject({ code });
    expect(cancel).toHaveBeenCalledOnce();
  });
  it('cancels a lying stream on transport, block or count overflow', async () => {
    for (const bytes of [new Uint8Array(8 * MiB + 1), car([await block(new Uint8Array(2 * MiB + 1))]),
      car(Array(257).fill(a))]) {
      const { fetch, cancel } = stream([bytes], true);
      const code = bytes.length > 8 * MiB ? 'TRANSPORT_LIMIT' : 'PROOF_LIMIT';
      await expect(fetchVerifiedIpfsFile({ ...options, fetch })).rejects.toMatchObject({ code });
      expect(cancel).toHaveBeenCalledOnce();
    }
  });
  it('accepts 8 MiB and cancels on the first extra byte across reads', async () => {
    const big = await block(new Uint8Array(2 * MiB));
    const overhead = headerLength({ roots: [a.cid] }) + blockLength(a) + 4 * (blockLength(big) - big.bytes.length);
    // The smaller last section uses a three-byte length instead of four.
    const last = await block(new Uint8Array(2 * MiB - overhead + 1));
    const bytes = car([a, big, big, big, last]);
    expect(bytes.length).toBe(8 * MiB);
    const chunks = [bytes.subarray(0, MiB), bytes.subarray(MiB)];
    expect(await fetchVerifiedIpfsFile({ ...options, fetch: stream(chunks).fetch })).toEqual(a.bytes);
    const { fetch, cancel } = stream([...chunks, Uint8Array.of(1)], true);
    await expect(fetchVerifiedIpfsFile({ ...options, fetch })).rejects.toMatchObject({ code: 'TRANSPORT_LIMIT' });
    expect(cancel).toHaveBeenCalledOnce();
  });
  it('allows exactly 256 blocks and a 2 MiB block', async () => {
    const big = await block(new Uint8Array(2 * MiB));
    const { fetch } = stream([car([big, ...Array(255).fill(a)])]);
    expect(await fetchVerifiedIpfsFile({ ...options, fetch, cid: big.cid, maxBytes: 2 * MiB })).toHaveLength(2 * MiB);
  });
  it('rejects depth 33', async () => {
    const blocks = [a];
    for (let i = 0; i < 33; i++) blocks.unshift(await file('', [blocks[0]], [3]));
    const { fetch, cancel } = stream([car(blocks)], true);
    await expect(fetchVerifiedIpfsFile({ ...options, fetch, cid: blocks[0].cid })).rejects.toMatchObject({ code: 'PROOF_LIMIT' });
    expect(cancel).toHaveBeenCalledOnce();
  });
  it('rejects file overflow', async () => {
    const { fetch, cancel } = stream([car([parent, a, b])], true);
    await expect(fetchVerifiedIpfsFile({ ...options, fetch, cid: parent.cid, maxBytes: 5 })).rejects.toMatchObject({ code: 'FILE_TOO_LARGE' });
    expect(cancel).toHaveBeenCalledOnce();
  });
  it('honors pre-abort and cancels a pending read', async () => {
    const { fetch, cancel } = stream([], true);
    const controller = new AbortController();
    const args = { ...options, fetch, signal: controller.signal };
    const pending = fetchVerifiedIpfsFile(args);
    await Promise.resolve();
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: 'ABORTED' });
    await expect(fetchVerifiedIpfsFile(args)).rejects.toBeInstanceOf(IpfsVerifyError);
    expect(fetch).toHaveBeenCalledOnce();
    expect(cancel).toHaveBeenCalledOnce();
  });
  it('normalizes a transport failure', async () => {
    const fetch = async () => { throw new TypeError('network failure'); };
    await expect(fetchVerifiedIpfsFile({ ...options, fetch })).rejects.toMatchObject({ code: 'HTTP_ERROR' });
  });
  it('times out at 20 seconds even if fetch ignores cancellation', async () => {
    vi.useFakeTimers();
    try {
      const pending = fetchVerifiedIpfsFile({ ...options, fetch: () => new Promise(() => {}) });
      const check = expect(pending).rejects.toMatchObject({ code: 'ABORTED' });
      await vi.advanceTimersByTimeAsync(20_000);
      await check;
    } finally {
      vi.useRealTimers();
    }
  });
});
