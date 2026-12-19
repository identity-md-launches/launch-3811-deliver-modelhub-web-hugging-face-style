import { computeDataRoot, deepHash, sha256 } from './hashes';

/** Reasons that an Arweave transaction could not be retrieved or verified. */
export type ArweaveVerifyErrorCode =
  | 'INVALID_ID'
  | 'TRANSPORT'
  | 'LIMIT'
  | 'BAD_PROOF'
  | 'WRONG_ID'
  | 'BAD_SIGNATURE'
  | 'SIZE_MISMATCH'
  | 'ROOT_MISMATCH'
  | 'UNSUPPORTED'
  | 'ABORTED';

/** A retrieval or verification failure with a machine-readable reason. */
export class ArweaveVerifyError extends Error {
  constructor(public readonly code: ArweaveVerifyErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ArweaveVerifyError';
  }
}

/** Inputs for retrieving a single, size-bounded Arweave transaction. */
export interface FetchVerifiedArweaveDataOptions {
  /** A bare transaction ID or an ar:// ID. */
  id: string;
  /** Absolute HTTPS gateway base URL, optionally including a path prefix. */
  gatewayUrl: string;
  /** Maximum permitted data size in bytes, as a positive safe integer. */
  maxBytes: number;
  /** Optional cancellation for the entire operation. */
  signal?: AbortSignal;
  /** Optional Fetch API implementation. Defaults to global fetch. */
  fetch?: typeof globalThis.fetch;
}

const headerLimit = 65_536;
const deadlineMs = 20_000;
const encoder = new TextEncoder();

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeBase64Url(value: unknown): Uint8Array<ArrayBuffer> | undefined {
  if (typeof value !== 'string' || /[^A-Za-z0-9_-]/.test(value) || value.length % 4 === 1) {
    return undefined;
  }
  const bytes = Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')),
    (character) => character.charCodeAt(0));
  return encodeBase64Url(bytes) === value ? bytes : undefined;
}

/**
 * Normalize a bare or ar:// transaction ID to its canonical bare form.
 * @throws {ArweaveVerifyError} With INVALID_ID for malformed or noncanonical IDs.
 */
export function parseArweaveId(text: string): string {
  const id = text.startsWith('ar://') ? text.slice(5) : text;
  if (id.length !== 43 || decodeBase64Url(id)?.length !== 32) {
    throw new ArweaveVerifyError('INVALID_ID', 'Expected a canonical 32-byte Arweave ID');
  }
  return id;
}

function proofBytes(value: unknown, field: string, length?: number): Uint8Array<ArrayBuffer> {
  const bytes = decodeBase64Url(value);
  if (!bytes || (length !== undefined && bytes.length !== length)) {
    throw new ArweaveVerifyError('BAD_PROOF', `Malformed transaction field: ${field}`);
  }
  return bytes;
}

function decimal(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length === 0 || /[^0-9]/.test(value) ||
      (value.length > 1 && value[0] === '0')) {
    throw new ArweaveVerifyError('BAD_PROOF', `Malformed transaction field: ${field}`);
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseHeader(bytes: Uint8Array<ArrayBuffer>, maxBytes: number) {
  let header: unknown;
  try {
    header = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch (cause) {
    throw new ArweaveVerifyError('BAD_PROOF', 'Invalid transaction JSON', { cause });
  }
  if (!isRecord(header)) throw new ArweaveVerifyError('BAD_PROOF', 'Expected a transaction object');
  if (header.format === 1 || 'signatureType' in header || 'signature_type' in header ||
      (header.format === undefined && ('bundledIn' in header || 'bundle' in header))) {
    throw new ArweaveVerifyError('UNSUPPORTED', 'Only format-2 RSA transactions are supported');
  }
  if (header.format !== 2) {
    throw new ArweaveVerifyError('BAD_PROOF', 'Expected a format-2 transaction header');
  }

  const owner = proofBytes(header.owner, 'owner');
  if (owner.length === 33 || owner.length === 65) {
    throw new ArweaveVerifyError('UNSUPPORTED', 'ECDSA owners are unsupported');
  }
  if (owner.length !== 512 || (owner[0] & 0x80) === 0 || (owner[511] & 1) === 0) {
    throw new ArweaveVerifyError('BAD_PROOF', 'Expected a 4096-bit RSA modulus');
  }
  const signature = proofBytes(header.signature, 'signature', 512);
  const root = proofBytes(header.data_root, 'data_root', 32);
  const sizeText = decimal(header.data_size, 'data_size');
  const size = Number(sizeText);
  if (size === 0) throw new ArweaveVerifyError('BAD_PROOF', 'Expected a positive data_size');
  if (size > maxBytes) throw new ArweaveVerifyError('LIMIT', 'Transaction data_size exceeds maxBytes');

  if (!Array.isArray(header.tags)) {
    throw new ArweaveVerifyError('BAD_PROOF', 'Expected a transaction tag array');
  }
  if (header.tags.length > 128) {
    throw new ArweaveVerifyError('LIMIT', 'Transaction has more than 128 tags');
  }
  const tags = header.tags.map((tag: unknown) => {
    if (!isRecord(tag)) throw new ArweaveVerifyError('BAD_PROOF', 'Malformed transaction tag');
    return [proofBytes(tag.name, 'tag name'), proofBytes(tag.value, 'tag value')];
  });

  return {
    id: header.id,
    owner: encodeBase64Url(owner),
    signature,
    size,
    root,
    signedFields: [
      encoder.encode('2'),
      owner,
      proofBytes(header.target, 'target'),
      encoder.encode(decimal(header.quantity, 'quantity')),
      encoder.encode(decimal(header.reward, 'reward')),
      proofBytes(header.last_tx, 'last_tx'),
      tags,
      encoder.encode(sizeText),
      root,
    ],
  };
}

function gatewayEndpoint(gatewayUrl: string, id: string): URL {
  try {
    const base = new URL(gatewayUrl);
    if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) {
      throw new Error('Expected an HTTPS base URL without credentials, query, or fragment');
    }
    base.pathname = `${base.pathname.replace(/\/+$/, '')}/tx/${id}`;
    return base;
  } catch (cause) {
    throw new ArweaveVerifyError('TRANSPORT', 'Invalid Arweave gateway URL', { cause });
  }
}

async function readBody(
  response: Response,
  capacity: number,
  signal: AbortSignal,
  exact: boolean,
): Promise<Uint8Array<ArrayBuffer>> {
  if (!response.ok || response.redirected) {
    void response.body?.cancel().catch(() => undefined);
    throw new ArweaveVerifyError('TRANSPORT', `Gateway response rejected (HTTP ${response.status})`);
  }
  const reader = response.body?.getReader();
  if (!reader) {
    throw new ArweaveVerifyError(exact ? 'SIZE_MISMATCH' : 'BAD_PROOF', 'Missing response body');
  }
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    signal.throwIfAborted();
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      bytes = new Uint8Array(capacity);
    } catch (cause) {
      throw new ArweaveVerifyError('LIMIT', 'Response exceeds available buffer capacity', { cause });
    }
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      if (value.length > capacity - size) {
        throw new ArweaveVerifyError(exact ? 'SIZE_MISMATCH' : 'LIMIT', 'Response exceeds expected byte count');
      }
      bytes.set(value, size);
      size += value.length;
    }
    if (exact && size !== capacity) {
      throw new ArweaveVerifyError('SIZE_MISMATCH', 'Response is shorter than signed data_size');
    }
    return bytes.subarray(0, size);
  } catch (cause) {
    cancel();
    throw cause;
  } finally {
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}

async function verify(
  options: FetchVerifiedArweaveDataOptions,
  signal: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  signal.throwIfAborted();
  const id = parseArweaveId(options.id);
  if (!Number.isSafeInteger(options.maxBytes) || options.maxBytes < 1) {
    throw new ArweaveVerifyError('LIMIT', 'maxBytes must be a positive safe integer');
  }
  const endpoint = gatewayEndpoint(options.gatewayUrl, id);
  const fetchResponse = options.fetch ?? globalThis.fetch.bind(globalThis);
  const request: RequestInit = { method: 'GET', redirect: 'error', credentials: 'omit', signal };
  const header = parseHeader(
    await readBody(await fetchResponse(endpoint.href, request), headerLimit, signal, false),
    options.maxBytes,
  );
  if (header.id !== id || encodeBase64Url(await sha256(header.signature)) !== id) {
    throw new ArweaveVerifyError('WRONG_ID', 'Transaction header or signature does not match the requested ID');
  }

  let validSignature: boolean;
  try {
    const key = await crypto.subtle.importKey('jwk',
      { kty: 'RSA', n: header.owner, e: 'AQAB' },
      { name: 'RSA-PSS', hash: 'SHA-256' }, false, ['verify']);
    validSignature = await crypto.subtle.verify(
      { name: 'RSA-PSS', saltLength: 32 }, key, header.signature, await deepHash(header.signedFields, signal),
    );
  } catch (cause) {
    throw new ArweaveVerifyError('BAD_SIGNATURE', 'Could not verify the RSA-PSS signature', { cause });
  }
  if (!validSignature) {
    throw new ArweaveVerifyError('BAD_SIGNATURE', 'Invalid RSA-PSS transaction signature');
  }

  signal.throwIfAborted();
  const data = await readBody(
    await fetchResponse(`${endpoint.href}/data.bin`, request),
    header.size,
    signal,
    true,
  );
  const actualRoot = await computeDataRoot(data, signal);
  if (!actualRoot.every((byte, index) => byte === header.root[index])) {
    throw new ArweaveVerifyError('ROOT_MISMATCH', 'Data does not match the signed data_root');
  }
  return data;
}

/**
 * Retrieve the data of a format-2 RSA transaction and verify its ID, signature,
 * exact data size, and Merkle root under a shared 20-second deadline.
 * @throws {ArweaveVerifyError} If retrieval, verification, or cancellation fails.
 */
export async function fetchVerifiedArweaveData(
  options: FetchVerifiedArweaveDataOptions,
): Promise<Uint8Array<ArrayBuffer>> {
  const controller = new AbortController();
  const abort = () => controller.abort(new ArweaveVerifyError('ABORTED', 'Retrieval was cancelled'));
  if (options.signal?.aborted) abort();
  options.signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => {
    controller.abort(new ArweaveVerifyError('ABORTED', 'Retrieval exceeded the 20-second deadline'));
  }, deadlineMs);
  try {
    controller.signal.throwIfAborted();
    return await new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
      controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true });
      void verify(options, controller.signal).then(resolve, reject);
    });
  } catch (cause) {
    if (controller.signal.aborted) throw controller.signal.reason;
    if (cause instanceof ArweaveVerifyError) throw cause;
    throw new ArweaveVerifyError('TRANSPORT', 'Could not retrieve or process the transaction', { cause });
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', abort);
  }
}
