import { base16, base16upper } from 'multiformats/bases/base16';
import { base32, base32upper } from 'multiformats/bases/base32';
import { base36, base36upper } from 'multiformats/bases/base36';
import { base58btc } from 'multiformats/bases/base58';
import { base64url } from 'multiformats/bases/base64';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { CID } from 'multiformats/cid';
import { ArweaveVerifyError, fetchVerifiedArweaveData, type ArweaveVerifyErrorCode } from '../arweave';
import { contentKey, type Cache } from '../cache';
import { fetchVerifiedIpfsFile, IpfsVerifyError, type IpfsVerifyCode } from '../ipfs';
import {
  MAX_MANIFEST_BYTES, ManifestError, parseImmutableId, parseManifestBytes, readmeText,
  type ImmutableId, type Manifest,
} from '../manifest';
import type { Settings } from '../settings';

export const CONTENT_VERIFIER_REVISION = 1;

export interface ContentOptions {
  settings: Pick<Settings, 'ipfsGatewayUrl' | 'arweaveGatewayUrl'>;
  cache: Pick<Cache, 'set'>;
  fetch?: typeof globalThis.fetch;
}

export type ContentSuccess = {
  ok: true;
  identifier: ImmutableId;
  retrieval: 'gateway';
  verification: 'verified';
  manifest: Manifest;
  readme:
    | { status: 'verified'; text: string; source: 'embedded' | 'standalone' }
    | { status: 'absent' }
    /** `reason` is set when a standalone README was found but could not be retrieved or verified. */
    | { status: 'unavailable'; reason?: string };
};

export type ContentError = {
  ok: false;
  code: IpfsVerifyCode | ArweaveVerifyErrorCode | 'INVALID_MANIFEST' | 'README_INTEGRITY' | 'TIMEOUT';
  message: string;
};

export type ContentResult = ContentSuccess | ContentError;
/** Standalone READMEs are bounded like manifests. */
export const MAX_README_BYTES = MAX_MANIFEST_BYTES;

export type ContentLoader = (manifestCID: string, signal?: AbortSignal) => Promise<ContentResult>;

const bases = base16.decoder.or(base16upper.decoder).or(base32.decoder).or(base32upper.decoder)
  .or(base36.decoder).or(base36upper.decoder).or(base58btc.decoder).or(base64url.decoder);

function canonicalId(input: string): ImmutableId {
  const identifier = parseImmutableId(input);
  if (identifier.kind === 'arweave' || identifier.id.startsWith('Qm')) return identifier;
  // Normalize CIDv1 multibase aliases for both the gateway and the metadata key.
  return { kind: 'ipfs', id: CID.decode(bases.decode(identifier.id)).toString() };
}

function cancelled(): ContentError {
  return { ok: false, code: 'ABORTED', message: 'Manifest load cancelled' };
}

// IndexedDB writes cannot be cancelled. Bound the wait even when the caller
// supplied no signal, and handle late failures after the caller has left.
function waitForMetadata(write: Promise<void>, signal?: AbortSignal): Promise<void> {
  return new Promise<void>(resolve => {
    function finish() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', finish);
      resolve();
    }
    const timer = setTimeout(finish, 1_000);
    if (signal?.aborted) finish();
    else signal?.addEventListener('abort', finish, { once: true });
    void write.then(finish, finish);
  });
}

/**
 * Every load requires verified retrieval, including after a prior successful load.
 * Metadata in the caller's IndexedDB cache contains no proof and cannot enable offline rendering.
 * Metadata writes are best effort and may finish after the loader returns.
 * ABORTED denotes caller cancellation. Verifier deadlines return TIMEOUT.
 */
export function createContentLoader({ settings, cache, fetch }: ContentOptions): ContentLoader {
  return async (input, signal) => {
    if (signal?.aborted) return cancelled();
    let identifier: ImmutableId;
    try {
      identifier = canonicalId(input);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Invalid immutable identifier';
      // parseImmutableId rejects some codecs and hash functions before the CAR verifier.
      const unsupported = /^(CID codec |multihash function )/.test(message);
      return { ok: false, code: unsupported ? 'UNSUPPORTED_CID' : 'INVALID_IDENTIFIER', message };
    }

    const { kind, id } = identifier;
    const options = { maxBytes: MAX_MANIFEST_BYTES, signal, fetch };

    async function standaloneReadme(uri: string, expected: string, signal?: AbortSignal): Promise<ContentSuccess['readme']> {
      let target: ImmutableId;
      try {
        target = canonicalId(uri);
      } catch {
        return { status: 'unavailable' };
      }
      let bytes: Uint8Array;
      try {
        const request = { maxBytes: MAX_README_BYTES, signal, fetch };
        bytes = target.kind === 'ipfs'
          ? await fetchVerifiedIpfsFile({ ...request, cid: target.id, gatewayUrl: settings.ipfsGatewayUrl })
          : await fetchVerifiedArweaveData({ ...request, id: target.id, gatewayUrl: settings.arweaveGatewayUrl });
      } catch {
        return { status: 'unavailable', reason: `README ${target.id} could not be retrieved and verified through the gateway.` };
      }
      if (bytesToHex(sha256(bytes)) !== expected.toLowerCase()) {
        return { status: 'unavailable', reason: 'The retrieved README does not match readme.sha256.' };
      }
      try {
        return { status: 'verified', text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), source: 'standalone' };
      } catch {
        return { status: 'unavailable', reason: 'The retrieved README is not valid UTF-8.' };
      }
    }
    try {
      const bytes = kind === 'ipfs'
        ? await fetchVerifiedIpfsFile({ ...options, cid: id, gatewayUrl: settings.ipfsGatewayUrl })
        : await fetchVerifiedArweaveData({ ...options, id, gatewayUrl: settings.arweaveGatewayUrl });
      if (signal?.aborted) return cancelled();

      const manifest = parseManifestBytes(bytes);
      const text = readmeText(manifest);
      if (manifest.readme?.content !== undefined && text === undefined) {
        return { ok: false, code: 'README_INTEGRITY', message: 'Embedded README failed SHA-256 verification' };
      }

      // A file proof authenticates no siblings. Never resolve a relative path against the app or gateway.
      // A readme.uri that is itself a bare immutable ID is retrieved through the verifying gateway,
      // then compared with readme.sha256 before it is rendered.
      const readme: ContentSuccess['readme'] = text !== undefined
        ? { status: 'verified', text, source: 'embedded' }
        : manifest.readme ? await standaloneReadme(manifest.readme.uri, manifest.readme.sha256, signal)
          : { status: 'absent' };
      if (signal?.aborted) return cancelled();
      try {
        const write = cache.set(contentKey(kind, id, CONTENT_VERIFIER_REVISION), {
          kind, id, schema: manifest.schema, sizeBytes: bytes.byteLength,
          readmeStatus: readme.status, verifiedAt: Date.now(),
        });
        await waitForMetadata(write, signal);
      } catch {
        // A closed or unavailable metadata store does not invalidate fresh proof.
      }
      if (signal?.aborted) return cancelled();
      return { ok: true, identifier, retrieval: 'gateway', verification: 'verified', manifest, readme };
    } catch (error) {
      if (signal?.aborted) return cancelled();
      if (error instanceof ManifestError) {
        return { ok: false, code: 'INVALID_MANIFEST', message: error.message };
      }
      if (error instanceof IpfsVerifyError || error instanceof ArweaveVerifyError) {
        if (error.code === 'ABORTED') {
          return { ok: false, code: 'TIMEOUT', message: 'Manifest retrieval timed out' };
        }
        if (error.code === 'UNSUPPORTED_CID') {
          return { ok: false, code: error.code, message: 'Only raw and DAG-PB SHA-256 CIDs are supported' };
        }
        return { ok: false, code: error.code, message: error.message };
      }
      return { ok: false, code: 'TRANSPORT', message: 'Could not retrieve verified manifest' };
    }
  };
}
