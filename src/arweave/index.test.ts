// @vitest-environment node
import deepHashImport from 'arweave/node/lib/deepHash.js';
import { computeRootHash } from 'arweave/node/lib/merkle.js';
import { b64UrlToBuffer, bufferTob64Url as encode } from 'arweave/node/lib/utils.js';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { fetchVerifiedArweaveData, parseArweaveId } from './index';

const gatewayUrl = 'https://gateway.example/arweave/';
const maxBytes = 1_048_576;
const textBytes = (text: string) => new TextEncoder().encode(text);

// The package's CommonJS module exposes its default on module.exports.
const referenceDeepHash = typeof deepHashImport === 'function'
  ? deepHashImport
  : (deepHashImport as { default: typeof deepHashImport }).default;

let keys: CryptoKeyPair;
let owner: string;
let header: Awaited<ReturnType<typeof signHeader>>;
const data = Uint8Array.of(42, 17, 200);

async function signatureId(signature: Uint8Array<ArrayBuffer>): Promise<string> {
  return encode(new Uint8Array(await crypto.subtle.digest('SHA-256', signature)));
}

async function signHeader(bytes: Uint8Array<ArrayBuffer>) {
  const root = await computeRootHash(bytes);
  const target = new Uint8Array(32).fill(9);
  const lastTx = new Uint8Array(48).fill(4);
  const tags = [
    [textBytes('Content-Type'), textBytes('application/json')],
    [textBytes('name'), Uint8Array.of(255, 0, 10)],
  ];
  const size = String(bytes.length);
  const payload = await referenceDeepHash([
    textBytes('2'), b64UrlToBuffer(owner), target, textBytes('0'),
    textBytes('123'), lastTx, tags, textBytes(size), root,
  ]);
  const signature = new Uint8Array(await crypto.subtle.sign(
    { name: 'RSA-PSS', saltLength: 32 }, keys.privateKey, new Uint8Array(payload),
  ));
  return {
    format: 2,
    id: await signatureId(signature),
    owner,
    target: encode(target),
    quantity: '0',
    reward: '123',
    last_tx: encode(lastTx),
    tags: tags.map(([name, value]) => ({ name: encode(name), value: encode(value) })),
    data_size: size,
    data_root: encode(root),
    signature: encode(signature),
    data: { ignored: true },
  };
}

beforeAll(async () => {
  keys = await crypto.subtle.generateKey({
    name: 'RSA-PSS',
    modulusLength: 4096,
    publicExponent: Uint8Array.of(1, 0, 1),
    hash: 'SHA-256',
  }, true, ['sign', 'verify']);
  owner = (await crypto.subtle.exportKey('jwk', keys.publicKey)).n!;
  header = await signHeader(data);
}, 20_000);

function mockGateway(proof: unknown = header, body: BodyInit = data) {
  return vi.fn<typeof fetch>()
    .mockImplementationOnce(async () => Response.json(proof))
    .mockImplementationOnce(async () => new Response(body));
}

describe('parseArweaveId', () => {
  const id = 'A'.repeat(43);

  it('normalizes both supported forms', () => {
    expect(parseArweaveId(id)).toBe(id);
    expect(parseArweaveId('ar://' + id)).toBe(id);
  });

  it.each([
    id + '/', id + '?query', id + '#fragment', id + '=', id + '\n',
    id.slice(1), id.slice(1) + 'B', 'AR://' + id, 'https://gateway.example/' + id,
  ])('rejects malformed or noncanonical ID %j', (input) => {
    expect(() => parseArweaveId(input)).toThrow(expect.objectContaining({ code: 'INVALID_ID' }));
  });
});

describe('fetchVerifiedArweaveData', () => {
  it('returns verified bytes and uses one credential-free signal for both requests', async () => {
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(data.subarray(0, 1));
        controller.enqueue(data.subarray(1));
        controller.close();
      },
    });
    const fetch = mockGateway(header, body);
    const result = await fetchVerifiedArweaveData({ id: 'ar://' + header.id, gatewayUrl, maxBytes, fetch });
    expect(result).toEqual(data);
    expect(fetch).toHaveBeenCalledTimes(2);
    const request = expect.objectContaining({ method: 'GET', redirect: 'error', credentials: 'omit' });
    expect(fetch).toHaveBeenNthCalledWith(1, gatewayUrl + 'tx/' + header.id, request);
    expect(fetch).toHaveBeenNthCalledWith(2, gatewayUrl + 'tx/' + header.id + '/data.bin', request);
    expect(fetch.mock.calls[0][1]?.signal).toBe(fetch.mock.calls[1][1]?.signal);
  });

  it.each([1, 262_144, 262_145, 1_048_576])('matches the arweave-js root for %i bytes', async (size) => {
    const bytes = Uint8Array.from({ length: size }, (_, index) => (index ^ (index >>> 9)) & 255);
    const proof = await signHeader(bytes);
    const result = await fetchVerifiedArweaveData({
      id: proof.id, gatewayUrl, maxBytes, fetch: mockGateway(proof, bytes),
    });
    expect(result.length).toBe(bytes.length);
    expect(result.every((byte, index) => byte === bytes[index])).toBe(true);
  });

  it('rejects a changed reward before requesting data', async () => {
    const fetch = mockGateway({ ...header, reward: '124' });
    await expect(fetchVerifiedArweaveData({ id: header.id, gatewayUrl, maxBytes, fetch }))
      .rejects.toMatchObject({ code: 'BAD_SIGNATURE' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('rejects a flipped signature bit through the ID check', async () => {
    const signature = new Uint8Array(b64UrlToBuffer(header.signature));
    signature[0] ^= 1;
    const fetch = mockGateway({ ...header, signature: encode(signature) });
    await expect(fetchVerifiedArweaveData({ id: header.id, gatewayUrl, maxBytes, fetch }))
      .rejects.toMatchObject({ code: 'WRONG_ID' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('rejects a flipped signature even if its ID is recomputed', async () => {
    const signature = new Uint8Array(b64UrlToBuffer(header.signature));
    signature[511] ^= 1;
    const id = await signatureId(signature);
    const fetch = mockGateway({ ...header, id, signature: encode(signature) });
    await expect(fetchVerifiedArweaveData({ id, gatewayUrl, maxBytes, fetch }))
      .rejects.toMatchObject({ code: 'BAD_SIGNATURE' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('rejects a header belonging to another ID', async () => {
    const fetch = mockGateway();
    await expect(fetchVerifiedArweaveData({ id: 'A'.repeat(43), gatewayUrl, maxBytes, fetch }))
      .rejects.toMatchObject({ code: 'WRONG_ID' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['wrong bytes', Uint8Array.of(42, 17, 201), 'ROOT_MISMATCH'],
    ['a short body', data.subarray(0, 2), 'SIZE_MISMATCH'],
  ] as const)('rejects %s', async (_label, body, code) => {
    const fetch = mockGateway(header, body);
    await expect(fetchVerifiedArweaveData({ id: header.id, gatewayUrl, maxBytes, fetch }))
      .rejects.toMatchObject({ code });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('cancels a long data body', async () => {
    const cancel = vi.fn();
    const body = new ReadableStream({
      start(controller) { controller.enqueue(Uint8Array.of(42, 17, 200, 1)); },
      cancel,
    });
    await expect(fetchVerifiedArweaveData({
      id: header.id, gatewayUrl, maxBytes, fetch: mockGateway(header, body),
    })).rejects.toMatchObject({ code: 'SIZE_MISMATCH' });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('cancels a header over 65,536 bytes', async () => {
    const cancel = vi.fn();
    const body = new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array(65_537)); },
      cancel,
    });
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(body));
    await expect(fetchVerifiedArweaveData({ id: header.id, gatewayUrl, maxBytes, fetch }))
      .rejects.toMatchObject({ code: 'LIMIT' });
    expect(cancel).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['format 1', { format: 1 }, 'UNSUPPORTED'],
    ['an ECDSA owner', { owner: encode(new Uint8Array(33)) }, 'UNSUPPORTED'],
    ['an ANS-104 item marker', { signatureType: 1 }, 'UNSUPPORTED'],
    ['a noncanonical size', { data_size: '03' }, 'BAD_PROOF'],
    ['an oversized signed size', { data_size: String(maxBytes + 1) }, 'LIMIT'],
    ['too many tags', { tags: Array.from({ length: 129 }, () => ({ name: '', value: '' })) }, 'LIMIT'],
  ] as const)('rejects %s before requesting data', async (_label, change, code) => {
    const fetch = mockGateway({ ...header, ...change });
    await expect(fetchVerifiedArweaveData({ id: header.id, gatewayUrl, maxBytes, fetch }))
      .rejects.toMatchObject({ code });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('reports an unsuccessful gateway response as a transport failure', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(null, { status: 404 }));
    await expect(fetchVerifiedArweaveData({ id: header.id, gatewayUrl, maxBytes, fetch }))
      .rejects.toMatchObject({ code: 'TRANSPORT' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('does not fetch when already cancelled', async () => {
    const fetch = mockGateway();
    await expect(fetchVerifiedArweaveData({
      id: header.id, gatewayUrl, maxBytes, fetch, signal: AbortSignal.abort(),
    })).rejects.toMatchObject({ code: 'ABORTED' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('cancels the reader on caller abort while the header is streaming', async () => {
    const controller = new AbortController();
    const cancel = vi.fn();
    const body = new ReadableStream({
      pull() { controller.abort(); },
      cancel,
    });
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(body));
    await expect(fetchVerifiedArweaveData({
      id: header.id, gatewayUrl, maxBytes, fetch, signal: controller.signal,
    })).rejects.toMatchObject({ code: 'ABORTED' });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('enforces the deadline even when injected fetch ignores abort', async () => {
    vi.useFakeTimers();
    try {
      const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(() => new Promise(() => {}));
      const operation = fetchVerifiedArweaveData({ id: header.id, gatewayUrl, maxBytes, fetch });
      const rejection = expect(operation).rejects.toMatchObject({ code: 'ABORTED' });
      await vi.advanceTimersByTimeAsync(20_000);
      await rejection;
      expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
