import { sha256 } from '@noble/hashes/sha2.js';
import { parseImmutableId } from './cid';
import { parseUniqueJson } from './json';
import { KNOWN_SOURCE_TYPES, MANIFEST_SCHEMA, type Manifest } from './types';

/** Largest accepted manifest document in bytes (1 MiB, inclusive). */
export const MAX_MANIFEST_BYTES = 1_048_576;

/** Limits copied from modelhub-cli manifest.py. */
export const MANIFEST_LIMITS = Object.freeze({
  builds: 256,
  shardsPerBuild: 4096,
  sourcesPerShard: 16,
  pathBytes: 512,
  pathComponentBytes: 255,
  licenseBytes: 128,
  links: 32,
  linkHrefBytes: 256,
  notesBytes: 1024,
  accelerators: 16,
  mergeParents: 64,
  sourceRefBytes: 1024,
  hardwareGb: 1_000_000,
});

/** Validation failure; `path` locates the offending value, e.g. `builds[0].shards[2].sha256`. */
export class ManifestError extends Error {
  readonly path: string;
  constructor(path: string, message: string) {
    super(`${path}: ${message}`);
    this.name = 'ManifestError';
    this.path = path;
  }
}

const KNOWN = new Set<string>(KNOWN_SOURCE_TYPES);
const enc = new TextEncoder();
const RE = {
  buildId: /^[a-z0-9][a-z0-9._-]{0,63}$/,
  format: /^[a-z0-9][a-z0-9+._-]{0,31}$/,
  quant: /^[A-Za-z0-9][A-Za-z0-9._+-]{0,31}$/,
  rel: /^[a-z][a-z0-9-]{0,31}$/,
  accel: /^[a-z0-9][a-z0-9+._-]{0,31}$/,
  sourceType: /^[a-z0-9][a-z0-9-]{0,31}$/,
  sha256: /^[0-9a-f]{64}$/,
  ih1: /^[0-9a-f]{40}$/,
  bytes32: /^0x[0-9a-f]{64}$/,
  arweave: /^[A-Za-z0-9_-]{43}$/,
  slugInner: /^[a-z0-9_./-]*$/,
  alnum: /^[a-z0-9]$/,
};

/** True when `type` is one of {@link KNOWN_SOURCE_TYPES}; false means an unverified mirror. */
export function isKnownSourceType(type: string): boolean {
  return KNOWN.has(type);
}

type Obj = Record<string, unknown>;

function fail(path: string, msg: string): never {
  throw new ManifestError(path, msg);
}

function obj(v: unknown, p: string): Obj {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) fail(p, 'must be a JSON object');
  return v as Obj;
}

function arr(v: unknown, p: string, min: number, max: number): unknown[] {
  if (!Array.isArray(v)) fail(p, 'must be a JSON array');
  if (v.length < min || v.length > max) fail(p, `must have ${min}-${max} items, got ${v.length}`);
  return v;
}

function keys(o: Obj, p: string, required: readonly string[], optional: readonly string[] = []): void {
  const missing = required.filter((k) => !Object.prototype.hasOwnProperty.call(o, k)).sort();
  if (missing.length) fail(p, `is missing: ${missing.join(', ')}`);
  const allowed = new Set([...required, ...optional]);
  const unknown = Object.keys(o).filter((k) => !allowed.has(k)).sort();
  if (unknown.length) fail(p, `has unknown keys: ${unknown.join(', ')}`);
}

function has(o: Obj, k: string): boolean {
  return Object.prototype.hasOwnProperty.call(o, k);
}

interface StrOpts {
  min?: number;
  max: number;
  re?: RegExp;
  noSpace?: boolean;
  allowControl?: boolean;
}

function str(v: unknown, p: string, o: StrOpts): string {
  if (typeof v !== 'string') fail(p, 'must be a string');
  if (/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(v)) fail(p, 'is not valid UTF-8');
  const n = enc.encode(v).length;
  const min = o.min ?? 0;
  if (n < min || n > o.max) fail(p, `must be ${min}-${o.max} bytes, got ${n}`);
  if (!o.allowControl && /[\x00-\x1f\x7f]/.test(v)) fail(p, 'contains control characters');
  if (o.noSpace && /\s/.test(v)) fail(p, 'must not contain whitespace');
  if (o.re && !o.re.test(v)) fail(p, `has an invalid format: ${JSON.stringify(v)}`);
  return v;
}

function int(v: unknown, p: string): number {
  if (typeof v !== 'number' || !Number.isInteger(v)) fail(p, 'must be an integer');
  if (v < 0) fail(p, `must be non-negative, got ${v}`);
  if (!Number.isSafeInteger(v)) fail(p, 'is too large to represent exactly');
  return v;
}

function hash(v: unknown, p: string): string {
  return str(v, p, { min: 64, max: 64, re: RE.sha256 });
}

function optNumber(v: unknown, p: string): void {
  if (v === null) return;
  if (typeof v !== 'number' || !Number.isFinite(v)) fail(p, 'must be a finite number or null');
  if (v < 0 || v > MANIFEST_LIMITS.hardwareGb) fail(p, `must be between 0 and ${MANIFEST_LIMITS.hardwareGb}`);
}

function slug(v: unknown, p: string): void {
  if (typeof v !== 'string') fail(p, 'must be a string');
  const n = enc.encode(v).length;
  if (n < 3 || n > 96) fail(p, `slug must be 3-96 bytes, got ${n}`);
  if (!RE.alnum.test(v[0]!) || !RE.alnum.test(v[v.length - 1]!)) fail(p, 'slug must start and end with a-z or 0-9');
  if (!RE.slugInner.test(v)) fail(p, 'slug allows only a-z 0-9 - _ . /');
}

/**
 * Check that `value` is a safe relative POSIX path (modelhub-cli `validate_relative_path`):
 * 1..512 bytes, no leading `/`, no `\` or `:`, no empty/`.`/`..` components, components at most 255 bytes,
 * no control characters. Throws {@link ManifestError} at `path`.
 */
export function validateRelativePath(value: unknown, path = 'path'): string {
  const s = str(value, path, { min: 1, max: MANIFEST_LIMITS.pathBytes });
  if (s.startsWith('/')) fail(path, 'must be relative');
  if (s.includes('\\') || s.includes(':')) fail(path, "must use '/' separators and no ':'");
  for (const c of s.split('/')) {
    if (c === '' || c === '.' || c === '..') fail(path, `has an unsafe component in ${JSON.stringify(s)}`);
    if (enc.encode(c).length > MANIFEST_LIMITS.pathComponentBytes) fail(path, 'has a component longer than 255 bytes');
  }
  return s;
}

function source(v: unknown, p: string): void {
  const o = obj(v, p);
  keys(o, p, ['type', 'ref']);
  const kind = str(o.type, `${p}.type`, { min: 1, max: 32, re: RE.sourceType });
  const ref = str(o.ref, `${p}.ref`, { min: 1, max: MANIFEST_LIMITS.sourceRefBytes, noSpace: true });
  const check = (id: string) => {
    try {
      parseImmutableId(id);
    } catch (e) {
      fail(`${p}.ref`, (e as Error).message);
    }
  };
  if (kind === 'ipfs') {
    if (ref.startsWith('ar://')) fail(`${p}.ref`, 'of type ipfs must not be an ar:// id');
    check(ref);
  } else if (kind === 'arweave') {
    const bare = ref.startsWith('ar://') ? ref.slice(5) : ref;
    if (!RE.arweave.test(bare)) fail(`${p}.ref`, 'of type arweave must be a 43-character transaction id');
    check(bare);
  } else if (kind === 'https') {
    if (!ref.startsWith('https://')) fail(`${p}.ref`, 'of type https must start with https://');
  }
}

function build(v: unknown, p: string): string {
  const b = obj(v, p);
  keys(b, p, ['id', 'format', 'sizeBytes', 'sha256', 'shards'], ['quantization', 'bittorrent']);
  const id = str(b.id, `${p}.id`, { min: 1, max: 64, re: RE.buildId });
  str(b.format, `${p}.format`, { min: 1, max: 32, re: RE.format });
  if (has(b, 'quantization')) str(b.quantization, `${p}.quantization`, { min: 1, max: 32, re: RE.quant });
  const declared = int(b.sizeBytes, `${p}.sizeBytes`);
  hash(b.sha256, `${p}.sha256`);
  if (has(b, 'bittorrent')) {
    const bp = `${p}.bittorrent`;
    const bt = obj(b.bittorrent, bp);
    keys(bt, bp, [], ['infoHash', 'infoHashV2']);
    if (Object.keys(bt).length === 0) fail(bp, 'needs infoHash and/or infoHashV2');
    if (has(bt, 'infoHash')) str(bt.infoHash, `${bp}.infoHash`, { min: 40, max: 40, re: RE.ih1 });
    if (has(bt, 'infoHashV2')) str(bt.infoHashV2, `${bp}.infoHashV2`, { min: 64, max: 64, re: RE.sha256 });
  }
  const shards = arr(b.shards, `${p}.shards`, 1, MANIFEST_LIMITS.shardsPerBuild);
  const seen = new Set<string>();
  let total = 0;
  shards.forEach((sv, i) => {
    const sp = `${p}.shards[${i}]`;
    const s = obj(sv, sp);
    keys(s, sp, ['index', 'path', 'sizeBytes', 'sha256', 'sources']);
    if (int(s.index, `${sp}.index`) !== i) fail(`${sp}.index`, `must be ${i} (contiguous zero-based order)`);
    const path = validateRelativePath(s.path, `${sp}.path`);
    total += int(s.sizeBytes, `${sp}.sizeBytes`);
    hash(s.sha256, `${sp}.sha256`);
    arr(s.sources, `${sp}.sources`, 0, MANIFEST_LIMITS.sourcesPerShard).forEach((src, j) => source(src, `${sp}.sources[${j}]`));
    if (seen.has(path)) fail(`${sp}.path`, `duplicate path ${JSON.stringify(path)}`);
    seen.add(path);
  });
  if (total !== declared) fail(`${p}.sizeBytes`, `is ${declared} but shards sum to ${total}`);
  return id;
}

/**
 * Validate an already-parsed `modelhub.manifest/1` document with the rules of modelhub-cli
 * `validate_manifest` at 48cec2e. Unknown keys are refused at every level, except `readme.content`,
 * which `modelhub pin` adds to the pinned bundle. Returns the input typed as {@link Manifest}
 * (not copied). Throws {@link ManifestError} on the first problem.
 */
export function validateManifest(value: unknown): Manifest {
  const d = obj(value, 'manifest');
  keys(d, 'manifest', ['schema', 'name', 'license', 'links', 'hardware', 'builds'], ['mergeParents', 'readme']);
  if (d.schema !== MANIFEST_SCHEMA) fail('schema', `must be ${JSON.stringify(MANIFEST_SCHEMA)}, got ${JSON.stringify(d.schema)}`);
  slug(d.name, 'name');
  str(d.license, 'license', { min: 1, max: MANIFEST_LIMITS.licenseBytes });
  arr(d.links, 'links', 0, MANIFEST_LIMITS.links).forEach((lv, i) => {
    const p = `links[${i}]`;
    const l = obj(lv, p);
    keys(l, p, ['rel', 'href']);
    str(l.rel, `${p}.rel`, { min: 1, max: 32, re: RE.rel });
    // The CLI's changelog rule (<=256 bytes) is subsumed by the 256-byte href limit.
    str(l.href, `${p}.href`, { min: 1, max: MANIFEST_LIMITS.linkHrefBytes, noSpace: true });
  });
  const hw = obj(d.hardware, 'hardware');
  keys(hw, 'hardware', ['minRamGb', 'minVramGb', 'accelerators', 'notes']);
  optNumber(hw.minRamGb, 'hardware.minRamGb');
  optNumber(hw.minVramGb, 'hardware.minVramGb');
  const accel = arr(hw.accelerators, 'hardware.accelerators', 0, MANIFEST_LIMITS.accelerators).map((a, i) =>
    str(a, `hardware.accelerators[${i}]`, { min: 1, max: 32, re: RE.accel }),
  );
  if (new Set(accel).size !== accel.length) fail('hardware.accelerators', 'must be unique');
  str(hw.notes, 'hardware.notes', { max: MANIFEST_LIMITS.notesBytes });
  if (has(d, 'mergeParents')) {
    arr(d.mergeParents, 'mergeParents', 0, MANIFEST_LIMITS.mergeParents).forEach((m, i) =>
      str(m, `mergeParents[${i}]`, { min: 66, max: 66, re: RE.bytes32 }),
    );
  }
  if (has(d, 'readme')) {
    const r = obj(d.readme, 'readme');
    keys(r, 'readme', ['uri', 'sha256'], ['content']);
    validateRelativePath(r.uri, 'readme.uri');
    hash(r.sha256, 'readme.sha256');
    if (has(r, 'content') && typeof r.content !== 'string') fail('readme.content', 'must be a string');
  }
  const ids = new Set<string>();
  arr(d.builds, 'builds', 1, MANIFEST_LIMITS.builds).forEach((bv, i) => {
    const id = build(bv, `builds[${i}]`);
    if (ids.has(id)) fail(`builds[${i}].id`, `duplicate build id ${JSON.stringify(id)}`);
    ids.add(id);
  });
  return d as unknown as Manifest;
}

/**
 * Parse and validate manifest bytes. Refuses more than {@link MAX_MANIFEST_BYTES} before decoding
 * (exactly that many pass), decodes UTF-8 fatally (a leading BOM is refused, as JSON.parse would),
 * rejects duplicate decoded object keys at every level, parses JSON with a 64-container
 * nesting bound, and runs {@link validateManifest}. Throws {@link ManifestError}.
 * Sizes above 2^53-1 are rejected: unlike Python integers, JS numbers cannot represent
 * all such sizes exactly. Existing exports and CLI optional readme.content are preserved.
 */
export function parseManifestBytes(bytes: Uint8Array): Manifest {
  if (bytes.byteLength > MAX_MANIFEST_BYTES) fail('manifest', `is ${bytes.byteLength} bytes; the limit is ${MAX_MANIFEST_BYTES}`);
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    fail('manifest', 'is not valid UTF-8');
  }
  let parsed: unknown;
  try {
    parsed = parseUniqueJson(text);
  } catch (e) {
    fail('manifest', `is not valid JSON: ${(e as Error).message}`);
  }
  return validateManifest(parsed);
}

function hex(b: Uint8Array): string {
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

/** Lowercase hex SHA-256 of `text` encoded as UTF-8. */
export function sha256HexOfText(text: string): string {
  return hex(sha256(enc.encode(text)));
}

/**
 * README text embedded by `modelhub pin` (`readme.content`), returned only when its UTF-8 SHA-256
 * equals `readme.sha256`; otherwise (absent, or mismatched) `undefined`.
 */
export function readmeText(manifest: Manifest): string | undefined {
  const r = manifest.readme;
  if (!r || typeof r.content !== 'string') return undefined;
  return sha256HexOfText(r.content) === r.sha256 ? r.content : undefined;
}
