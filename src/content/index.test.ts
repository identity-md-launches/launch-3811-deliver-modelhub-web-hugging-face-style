// @vitest-environment node
import 'fake-indexeddb/auto';
import { blockLength, createWriter, headerLength, type Block } from '@ipld/car/buffer-writer';
import deepHashImport from 'arweave/node/lib/deepHash.js';
import { computeRootHash } from 'arweave/node/lib/merkle.js';
import { b64UrlToBuffer, bufferTob64Url as encode } from 'arweave/node/lib/utils.js';
import { base16 } from 'multiformats/bases/base16';
import { CID } from 'multiformats/cid';
import { sha256, sha512 } from 'multiformats/hashes/sha2';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { contentKey, openCache } from '../cache';
import { sha256HexOfText } from '../manifest';
import { CONTENT_VERIFIER_REVISION, createContentLoader } from './index';

// Synthetic test data only. Neither gateway contacts the network.
const settings = {
  ipfsGatewayUrl: 'https://car.test/prefix/ipfs/',
  arweaveGatewayUrl: 'https://tx.test/prefix/',
};
const bytes = (value: string) => new TextEncoder().encode(value);
const content = '# Test README 🎉\n';
const readme = { uri: 'README.md', content, sha256: sha256HexOfText(content) };
const file = { sizeBytes: 3, sha256: sha256HexOfText('abc') };
const manifest = {
  schema: 'modelhub.manifest/1', name: 'test-model', license: 'mit', links: [],
  hardware: { minRamGb: null, minVramGb: null, accelerators: [], notes: '' },
  builds: [{
    id: 'test', format: 'gguf', ...file,
    shards: [{ index: 0, path: 'test.gguf', ...file, sources: [] }],
  }],
  readme,
};
const json = JSON.stringify(manifest);
const data = bytes(json);
const loader = (fetch: typeof globalThis.fetch) =>
  createContentLoader({ settings, fetch, cache: { set: async () => {} } });

async function car(text = json) {
  const blockBytes = bytes(text);
  const cid = CID.createV1(0x55, await sha256.digest(blockBytes)) as Block['cid'];
  const block = { cid, bytes: blockBytes };
  const header = { roots: [cid] };
  const writer = createWriter(new ArrayBuffer(headerLength(header) + blockLength(block)), header);
  writer.write(block);
  const body = new Uint8Array(writer.close());
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(body.subarray(0, 100));
      controller.enqueue(body.subarray(100));
      controller.close();
    },
  }), { headers: { 'Content-Type': 'application/vnd.ipld.car' } }));
  return { cid, id: cid.toString(), body, fetch };
}

describe('verified content', () => {
  it('normalizes CID encodings and returns only authenticated manifest and README', async () => {
    const { cid, id, fetch } = await car();
    const result = await loader(fetch)('ipfs://' + cid.toString(base16));
    expect(result).toEqual({
      ok: true, identifier: { kind: 'ipfs', id }, retrieval: 'gateway', verification: 'verified',
      manifest, readme: { status: 'verified', text: content, source: 'embedded' },
    });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(settings.ipfsGatewayUrl + id + '?format=car',
      expect.objectContaining({ headers: { Accept: expect.stringContaining('application/vnd.ipld.car') } }));
  });

  it.each(['ipns://model', 'https://gateway.test/model', '/ipfs/model', 'invalid'])(
    'rejects %s before retrieval', async input => {
      const fetch = vi.fn<typeof globalThis.fetch>();
      expect(await loader(fetch)(input)).toMatchObject({ ok: false, code: 'INVALID_IDENTIFIER' });
      expect(fetch).not.toHaveBeenCalled();
    });

  it('reports unsupported codecs and hashes without contacting a gateway', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    for (const cid of [
      CID.createV1(0x71, await sha256.digest(data)),
      CID.createV1(0x72, await sha256.digest(data)),
      CID.createV1(0x55, await sha512.digest(data)),
    ]) {
      expect(await loader(fetch)(cid.toString())).toMatchObject({ ok: false, code: 'UNSUPPORTED_CID' });
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('never accepts a valid CAR for a different requested root or caches its metadata', async () => {
    const requested = await car();
    const other = await car(json.replace('test-model', 'other-model'));
    const cache = { set: vi.fn(async () => {}) };
    const load = createContentLoader({ settings, cache, fetch: other.fetch });
    expect(await load(requested.id)).toMatchObject({ ok: false, code: 'MISSING_ROOT' });
    expect(other.fetch).toHaveBeenCalledTimes(1);
    expect(cache.set).not.toHaveBeenCalled();
  });

  it('rejects altered CAR bytes before parsing the damaged JSON', async () => {
    const { body, fetch, id } = await car();
    body[body.length - 1] ^= 1;
    expect(await loader(fetch)(id)).toMatchObject({ ok: false, code: 'BLOCK_HASH_MISMATCH' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('rejects gateway JSON without a fallback request', async () => {
    const { id } = await car();
    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json(manifest));
    expect(await loader(fetch)(id)).toMatchObject({ ok: false, code: 'CONTENT_TYPE' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('enforces the inclusive byte limit without Content-Length', async () => {
    const padded = json + ' '.repeat(1_048_576 - data.length);
    const exact = await car(padded);
    expect((await loader(exact.fetch)(exact.id)).ok).toBe(true);
    const overflow = await car(padded + ' ');
    expect(await loader(overflow.fetch)(overflow.id)).toMatchObject({ ok: false, code: 'FILE_TOO_LARGE' });
  });

  it.each([
    json.replace('manifest/1', 'manifest/2'),
    json.replace('"name":', '"name":"duplicate","name":'),
  ])('refuses authenticated invalid JSON or schema %#', async text => {
    const { id, fetch } = await car(text);
    expect(await loader(fetch)(id)).toMatchObject({ ok: false, code: 'INVALID_MANIFEST' });
  });

  it('rejects an embedded digest mismatch even for an empty string', async () => {
    const { id, fetch } = await car(JSON.stringify({ ...manifest, readme: { ...readme, content: '' } }));
    expect(await loader(fetch)(id)).toMatchObject({ ok: false, code: 'README_INTEGRITY' });
  });

  it('does not fetch an unauthenticated relative README', async () => {
    const reference = { uri: readme.uri, sha256: readme.sha256 };
    const { id, fetch } = await car(JSON.stringify({ ...manifest, readme: reference }));
    expect(await loader(fetch)(id)).toMatchObject({ ok: true, readme: { status: 'unavailable' } });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  describe('standalone README named by an immutable readme.uri', () => {
    const text = '# Tiny model\n\nVerified README text.\n';
    async function serve(sha = sha256HexOfText(text)) {
      const doc = await car(text);
      const top = await car(JSON.stringify({ ...manifest, readme: { uri: doc.id, sha256: sha } }));
      const fetch = vi.fn<typeof globalThis.fetch>(async input => {
        const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        return (href.includes(doc.id) ? doc.fetch : top.fetch)(input);
      });
      return { doc, top, fetch };
    }

    it('retrieves the README CID through the gateway and verifies it against readme.sha256', async () => {
      const { doc, top, fetch } = await serve();
      expect(doc.id).toBe('bafkreiaimmcdrjwxfvrxqxi43gpzz57khzp553n4hf2bg2cireykuqmw6e');
      expect(await loader(fetch)(top.id)).toMatchObject({
        ok: true, readme: { status: 'verified', text, source: 'standalone' },
      });
      expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
        `https://car.test/prefix/ipfs/${top.id}?format=car`, `https://car.test/prefix/ipfs/${doc.id}?format=car`,
      ]);
    });

    it('keeps the manifest verified but refuses a README whose bytes do not match readme.sha256', async () => {
      const { top, fetch } = await serve(sha256HexOfText('something else'));
      const result = await loader(fetch)(top.id);
      expect(result).toMatchObject({ ok: true, readme: { status: 'unavailable', reason: expect.stringMatching(/does not match/) } });
    });
  });

  it('persists only metadata and never renders forged cache entries, even offline', async () => {
    const { id, fetch } = await car();
    const name = 'content-test';
    const key = contentKey('ipfs', id, CONTENT_VERIFIER_REVISION);
    const first = await openCache({ name });
    try {
      expect((await createContentLoader({ settings, cache: first, fetch })(id)).ok).toBe(true);
    } finally {
      first.close();
    }
    const cache = await openCache({ name });
    try {
      expect(await cache.get(key)).toEqual({
        kind: 'ipfs', id, schema: manifest.schema, sizeBytes: data.length,
        readmeStatus: 'verified', verifiedAt: expect.any(Number),
      });
      await cache.set(key, { verified: true, manifest: { ...manifest, name: 'forged' } });
      const load = createContentLoader({ settings, cache, fetch });
      fetch.mockRejectedValueOnce(new Error('offline'));
      expect(await load(id)).toMatchObject({ ok: false, code: 'HTTP_ERROR' });
      expect(await load('ipfs://' + id)).toMatchObject({ ok: true, manifest });
      expect(fetch).toHaveBeenCalledTimes(3);
      expect(await cache.get(key)).not.toHaveProperty('manifest');
    } finally {
      cache.close();
    }
  });

  it('supports cancellation before and during retrieval', async () => {
    const { id } = await car();
    const fetch = vi.fn<typeof globalThis.fetch>(() => new Promise(() => {}));
    const load = loader(fetch);
    const controller = new AbortController();
    expect(await load(id, AbortSignal.abort())).toMatchObject({ ok: false, code: 'ABORTED' });
    expect(fetch).not.toHaveBeenCalled();
    const pending = load(id, controller.signal);
    controller.abort();
    expect(await pending).toMatchObject({ ok: false, code: 'ABORTED' });
    expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });

  it('returns fresh verified content even if the metadata write stalls', async () => {
    const { id, fetch } = await car();
    const cache = { set: vi.fn(() => new Promise<void>(() => {})) };
    vi.useFakeTimers();
    try {
      const pending = createContentLoader({ settings, cache, fetch })(id);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(cache.set).toHaveBeenCalledTimes(1);
      expect(await pending).toMatchObject({ ok: true, manifest });
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('can cancel while metadata storage is still pending', async () => {
    const { id, fetch } = await car();
    const controller = new AbortController();
    const cache = {
      set: () => new Promise<void>(() => queueMicrotask(() => controller.abort())),
    };
    const load = createContentLoader({ settings, cache, fetch });
    expect(await load(id, controller.signal)).toMatchObject({ ok: false, code: 'ABORTED' });
  });

  it('distinguishes verifier deadlines from caller cancellation', async () => {
    const { id } = await car();
    vi.useFakeTimers();
    try {
      const pending = loader(() => new Promise(() => {}))(id);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(await pending).toMatchObject({ ok: false, code: 'TIMEOUT' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('returns verified content with no README even when metadata storage fails', async () => {
    const { id, fetch } = await car(JSON.stringify({ ...manifest, readme: undefined }));
    const cache = { set: async () => { throw new Error('closed'); } };
    const load = createContentLoader({ settings, cache, fetch });
    expect(await load(id)).toMatchObject({ ok: true, readme: { status: 'absent' } });
  });
});

// Generate a real format-2 signature with an ephemeral test key and arweave-js.
async function signedHeader() {
  const keys = await crypto.subtle.generateKey({
    name: 'RSA-PSS', hash: 'SHA-256', modulusLength: 4096, publicExponent: Uint8Array.of(1, 0, 1),
  }, true, ['sign', 'verify']);
  const owner = (await crypto.subtle.exportKey('jwk', keys.publicKey)).n!;
  const root = await computeRootHash(data);
  const size = String(data.length);
  const anchor = new Uint8Array(48);
  const deepHash = typeof deepHashImport === 'function'
    ? deepHashImport
    : (deepHashImport as { default: typeof deepHashImport }).default;
  const payload = await deepHash([
    bytes('2'), b64UrlToBuffer(owner), bytes(''), bytes('0'), bytes('123'), anchor, [], bytes(size), root,
  ]);
  const signature = new Uint8Array(await crypto.subtle.sign(
    { name: 'RSA-PSS', saltLength: 32 }, keys.privateKey, new Uint8Array(payload),
  ));
  return {
    format: 2, owner, quantity: '0', target: '', reward: '123', last_tx: encode(anchor), tags: [],
    data_size: size, data_root: encode(root), signature: encode(signature),
    id: encode(new Uint8Array(await crypto.subtle.digest('SHA-256', signature))),
  };
}

describe('Arweave dispatch', () => {
  let header: Awaited<ReturnType<typeof signedHeader>>;
  beforeAll(async () => { header = await signedHeader(); }, 30_000);

  function gateway(proof = header, body = data) {
    return vi.fn<typeof fetch>()
      .mockImplementationOnce(async () => Response.json(proof))
      .mockImplementationOnce(async () => new Response(body));
  }

  it('authenticates the transaction and data through the configured gateway', async () => {
    const fetch = gateway();
    expect(await loader(fetch)('ar://' + header.id)).toEqual({
      ok: true, identifier: { kind: 'arweave', id: header.id }, retrieval: 'gateway',
      verification: 'verified', manifest, readme: { status: 'verified', text: content, source: 'embedded' },
    });
    const url = settings.arweaveGatewayUrl + 'tx/' + header.id;
    expect(fetch.mock.calls.map(([endpoint]) => endpoint)).toEqual([url, url + '/data.bin']);
  });

  it('rejects a genuine signature relabelled with a different transaction ID', async () => {
    const id = encode((await sha256.digest(data)).digest);
    const fetch = gateway({ ...header, id });
    expect(await loader(fetch)(id)).toMatchObject({ ok: false, code: 'WRONG_ID' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('honors cancellation during the second request without storing metadata', async () => {
    const controller = new AbortController();
    const cache = { set: vi.fn(async () => {}) };
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockImplementationOnce(async () => Response.json(header))
      .mockImplementationOnce(async () => {
        controller.abort();
        return new Response(data);
      });
    const load = createContentLoader({ settings, cache, fetch });
    expect(await load(header.id, controller.signal)).toMatchObject({ ok: false, code: 'ABORTED' });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(cache.set).not.toHaveBeenCalled();
  });

  it('rejects altered signed fields before requesting data', async () => {
    const fetch = gateway({ ...header, reward: '124' });
    expect(await loader(fetch)(header.id)).toMatchObject({ ok: false, code: 'BAD_SIGNATURE' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('rejects same-length data substitution', async () => {
    const fetch = gateway(header, bytes(json.replace('test-model', 'fake-model')));
    expect(await loader(fetch)(header.id)).toMatchObject({ ok: false, code: 'ROOT_MISMATCH' });
  });

  it('reports unsupported proof forms explicitly', async () => {
    const fetch = gateway({ ...header, format: 1 });
    expect(await loader(fetch)(header.id)).toMatchObject({ ok: false, code: 'UNSUPPORTED' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('rejects a declared size beyond 1 MiB before fetching the body', async () => {
    const fetch = gateway({ ...header, data_size: '1048577' });
    expect(await loader(fetch)(header.id)).toMatchObject({ ok: false, code: 'LIMIT' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
