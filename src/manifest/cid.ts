import { CID } from 'multiformats/cid';
import { base16, base16upper } from 'multiformats/bases/base16';
import { base32, base32upper } from 'multiformats/bases/base32';
import { base36, base36upper } from 'multiformats/bases/base36';
import { base58btc } from 'multiformats/bases/base58';
import { base64url } from 'multiformats/bases/base64';
import type { MultibaseCodec } from 'multiformats/bases/interface';

/** Multibases accepted for CIDv1 strings, keyed by their prefix character (as in modelhub-cli). */
const BASES: Record<string, MultibaseCodec<string>> = {
  b: base32,
  B: base32upper,
  z: base58btc,
  k: base36,
  K: base36upper,
  f: base16,
  F: base16upper,
  u: base64url,
};

/** Immutable content codecs: dag-pb, raw, dag-cbor, dag-json. */
const ALLOWED_CODECS = new Set([0x70, 0x55, 0x71, 0x0129]);
/** Hash function code to required digest length. */
const ALLOWED_HASHES = new Map<number, number>([
  [0x12, 32], // sha2-256
  [0x13, 64], // sha2-512
  [0x16, 32], // sha3-256
  [0x14, 64], // sha3-512
  [0xb220, 32], // blake2b-256
  [0x1e, 32], // blake3
]);

const ARWEAVE_RE = /^[A-Za-z0-9_-]{43}$/;
const CID_CHARS_RE = /^[A-Za-z0-9_-]+$/;
const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** Kind of an accepted immutable identifier. */
export type ImmutableIdKind = 'ipfs' | 'arweave';

/** A parsed immutable manifest identifier. `id` is the bare CID or Arweave transaction id. */
export interface ImmutableId {
  readonly kind: ImmutableIdKind;
  readonly id: string;
}

function checkArweaveId(value: string): void {
  if (!ARWEAVE_RE.test(value)) throw new Error('Arweave transaction id must be exactly 43 base64url characters');
  // 43 chars = 258 bits; the last char carries 2 padding bits that must be zero for canonical 32 bytes.
  if ((B64URL.indexOf(value[42]!) & 0b11) !== 0) throw new Error('Arweave transaction id is not canonical base64url');
}

function checkIpfsCid(value: string): void {
  if (!CID_CHARS_RE.test(value)) throw new Error('CID contains characters outside its multibase alphabet');
  let cid: CID;
  let v0 = false;
  try {
    if (value.length === 46 && value.startsWith('Qm')) {
      cid = CID.parse(value);
      v0 = true;
    } else {
      const base = BASES[value[0]!];
      if (!base) throw new Error(`multibase prefix ${value[0]} is not accepted`);
      cid = CID.decode(base.decoder.decode(value));
    }
  } catch (e) {
    throw new Error(`not a valid CID: ${(e as Error).message}`);
  }
  if (cid.version === 0 && !v0) throw new Error('CIDv0 must be 46 base58btc characters starting with Qm');
  if (!ALLOWED_CODECS.has(cid.code)) throw new Error(`CID codec 0x${cid.code.toString(16)} is not an immutable content codec`);
  const expected = ALLOWED_HASHES.get(cid.multihash.code);
  if (expected === undefined) throw new Error(`multihash function 0x${cid.multihash.code.toString(16)} is not accepted`);
  if (cid.multihash.digest.length !== expected) throw new Error(`digest must be ${expected} bytes`);
  const reencoded = v0 ? cid.toString() : cid.toString(BASES[value[0]!]!.encoder);
  if (reencoded !== value) throw new Error('CID is not in canonical encoding');
}

/**
 * Parse an immutable manifest identifier exactly as modelhub-cli's `validate_manifest_cid` accepts it:
 * a bare CIDv0/CIDv1, a bare 43-character Arweave transaction id, `ipfs://<cid>` or `ar://<txid>`,
 * 1..128 bytes. Mutable names (ipns://, http(s)://, paths) are refused. Throws `Error` when refused.
 */
export function parseImmutableId(value: unknown): ImmutableId {
  if (typeof value !== 'string') throw new Error('manifestCID must be a string');
  if (value.length < 1 || value.length > 128 || !/^[\x21-\x7e]+$/.test(value)) {
    throw new Error('manifestCID must be 1-128 bytes of printable ASCII without whitespace');
  }
  const lower = value.toLowerCase();
  if (lower.startsWith('ipfs://')) {
    if (!value.startsWith('ipfs://')) throw new Error('ipfs:// scheme must be lowercase');
    const id = value.slice(7);
    checkIpfsCid(id);
    return { kind: 'ipfs', id };
  }
  if (lower.startsWith('ar://')) {
    if (!value.startsWith('ar://')) throw new Error('ar:// scheme must be lowercase');
    const id = value.slice(5);
    checkArweaveId(id);
    return { kind: 'arweave', id };
  }
  if (/[:/?#]/.test(value)) throw new Error('mutable names (ipns://, http(s)://, paths) are refused');
  if (ARWEAVE_RE.test(value)) {
    checkArweaveId(value);
    return { kind: 'arweave', id: value };
  }
  checkIpfsCid(value);
  return { kind: 'ipfs', id: value };
}

/** True when {@link parseImmutableId} accepts `value`. */
export function isImmutableId(value: unknown): boolean {
  try {
    parseImmutableId(value);
    return true;
  } catch {
    return false;
  }
}
