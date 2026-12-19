import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

/** Exclusive browser hashing limit of 2 GB (2,000,000,000 bytes). */
export const MAX_BROWSER_HASH_BYTES = 2_000_000_000;

/** True for non-negative sizes strictly below 2,000,000,000 bytes. */
export function canHashInBrowser(size: number): boolean {
  return typeof size === 'number' && Number.isFinite(size) && size >= 0 && size < MAX_BROWSER_HASH_BYTES;
}

/** The part of `Blob` that {@link hashFile} uses. */
export interface HashableBlob {
  readonly size: number;
  stream(): ReadableStream<Uint8Array>;
}

/** Options for {@link hashFile}. */
export interface HashFileOptions {
  /** Expected hex SHA-256 from the manifest (case-insensitive; `sha256:` prefix allowed). */
  readonly expectedSha256: string;
  /** Expected size in bytes from the manifest. */
  readonly expectedSize: number;
  /** Aborts the read; the promise rejects with an `AbortError`. */
  readonly signal?: AbortSignal;
  /** Called after each chunk with bytes hashed so far and the blob's size. */
  readonly onProgress?: (bytesHashed: number, totalBytes: number) => void;
}

/** Result of {@link hashFile}. */
export interface HashFileResult {
  /** Lower-case hex SHA-256 of the streamed bytes. */
  readonly sha256: string;
  /** True when both the blob's size and the bytes read equal `expectedSize`. */
  readonly sizeMatches: boolean;
  /** True when `sha256` equals `expectedSha256`. */
  readonly hashMatches: boolean;
}

function abortError(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) return signal.reason;
  return new DOMException('The hash was aborted', 'AbortError');
}

function normalizeExpected(hex: string): string | null {
  if (typeof hex !== 'string') return null;
  const body = hex.trim().replace(/^sha256:/i, '').toLowerCase();
  return /^[0-9a-f]{64}$/.test(body) ? body : null;
}

/**
 * Streams `blob.stream()` through SHA-256 chunk by chunk (the whole file is
 * never held in memory) and compares the digest and size with the manifest.
 * Declared and streamed sizes must both be below 2,000,000,000 bytes.
 * Rejects oversized blobs before opening the stream. If a chunk reaches or
 * crosses the limit, cancels the reader before hashing that chunk and rejects
 * with a RangeError. Aborts reject with an AbortError or the signal's reason.
 */
export async function hashFile(blob: HashableBlob, options: HashFileOptions): Promise<HashFileResult> {
  const { expectedSha256, expectedSize, signal, onProgress } = options;
  if (!canHashInBrowser(blob.size)) {
    throw new RangeError(
      `File is ${blob.size} bytes; in-browser hashing is limited to files under ${MAX_BROWSER_HASH_BYTES} bytes. Use modelhub-cli manifest verify.`,
    );
  }
  if (signal?.aborted) throw abortError(signal);
  const hasher = sha256.create();
  const reader = blob.stream().getReader();
  let read = 0;
  const onAbort = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (signal?.aborted) throw abortError(signal);
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      read += value.byteLength;
      if (!canHashInBrowser(read)) {
        throw new RangeError(
          `Stream must be under ${MAX_BROWSER_HASH_BYTES} bytes for in-browser hashing. Use modelhub-cli manifest verify.`,
        );
      }
      hasher.update(value);
      onProgress?.(read, blob.size);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    signal?.removeEventListener('abort', onAbort);
    reader.releaseLock();
  }
  const digest = bytesToHex(hasher.digest());
  const expected = normalizeExpected(expectedSha256);
  return {
    sha256: digest,
    sizeMatches: blob.size === expectedSize && read === expectedSize,
    hashMatches: expected !== null && expected === digest,
  };
}
