import { sha256 } from '@noble/hashes/sha2.js';
import { describe, expect, it } from 'vitest';
import {
  KNOWN_SOURCE_TYPES,
  MAX_MANIFEST_BYTES,
  ManifestError,
  isImmutableId,
  isKnownSourceType,
  parseImmutableId,
  parseManifestBytes,
  readmeText,
  validateManifest,
  validateRelativePath,
} from './index';

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const H = (s: string) => hex(sha256(new TextEncoder().encode(s)));
const ABC = H('abc');
const CIDV1 = 'bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku';
const CIDV0 = 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG';

// The CLI's _minimal() fixture from tests/test_manifest.py at 48cec2e.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function minimal(): any {
  return {
    schema: 'modelhub.manifest/1',
    name: 'demo-model',
    license: 'mit',
    links: [],
    hardware: { minRamGb: null, minVramGb: null, accelerators: [], notes: '' },
    builds: [
      {
        id: 'only',
        format: 'gguf',
        sizeBytes: 3,
        sha256: ABC,
        shards: [{ index: 0, path: 'm.gguf', sizeBytes: 3, sha256: ABC, sources: [] }],
      },
    ],
  };
}

function full() {
  const d = minimal();
  d.links = [{ rel: 'homepage', href: 'https://example.invalid/demo' }];
  d.hardware = { minRamGb: 16, minVramGb: 8.5, accelerators: ['cuda', 'metal'], notes: 'q4 fits' };
  d.readme = { uri: 'README.md', sha256: H('# demo\n') };
  d.mergeParents = ['0x' + 'ab'.repeat(32)];
  d.builds[0].quantization = 'Q4_K_M';
  d.builds[0].bittorrent = { infoHash: 'c'.repeat(40), infoHashV2: 'd'.repeat(64) };
  return d;
}

function errPath(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ManifestError);
    return (e as ManifestError).path;
  }
  throw new Error('expected ManifestError');
}

const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));

/** JSON of `doc` padded with trailing spaces to exactly `n` bytes. */
function padded(doc: unknown, n: number): Uint8Array {
  const base = JSON.stringify(doc);
  return new TextEncoder().encode(base + ' '.repeat(n - new TextEncoder().encode(base).byteLength));
}

describe('validateManifest', () => {
  it('accepts the CLI minimal fixture with optional fields absent', () => {
    const m = validateManifest(minimal());
    expect(m.readme).toBeUndefined();
    expect(m.mergeParents).toBeUndefined();
    expect(m.builds[0]!.quantization).toBeUndefined();
    expect(m.builds[0]!.bittorrent).toBeUndefined();
  });

  it('accepts all optional fields present', () => {
    const m = validateManifest(full());
    expect(m.builds[0]!.bittorrent?.infoHashV2).toBe('d'.repeat(64));
    expect(m.hardware.minVramGb).toBe(8.5);
  });

  it('accepts a bittorrent object with only one hash', () => {
    const d = minimal();
    d.builds[0].bittorrent = { infoHashV2: 'd'.repeat(64) };
    expect(() => validateManifest(d)).not.toThrow();
  });

  it('keeps known and unknown source types', () => {
    const d = minimal();
    d.builds[0].shards[0].sources = [
      { type: 'ipfs', ref: `ipfs://${CIDV1}` },
      { type: 'ipfs', ref: CIDV0 },
      { type: 'arweave', ref: 'ar://' + 'A'.repeat(43) },
      { type: 'https', ref: 'https://example.invalid/m.gguf' },
      { type: 'walrus', ref: 'walrus:blob' },
      { type: 'sia', ref: 'sia://nowhere' },
      { type: 'from-the-future', ref: 'anything-at-all' },
    ];
    const m = validateManifest(d);
    const types = m.builds[0]!.shards[0]!.sources.map((s) => s.type);
    expect(types).toContain('from-the-future');
    expect(isKnownSourceType('from-the-future')).toBe(false);
    for (const t of KNOWN_SOURCE_TYPES) expect(isKnownSourceType(t)).toBe(true);
  });

  it.each([
    [{ type: 'https', ref: 'http://example.invalid/x' }],
    [{ type: 'ipfs', ref: 'ipns://k51qzi5uqu5dh' }],
    [{ type: 'ipfs', ref: 'ar://' + 'A'.repeat(43) }],
    [{ type: 'arweave', ref: 'A'.repeat(42) }],
    [{ type: 'arweave', ref: `ipfs://${CIDV1}` }],
    [{ type: 'Bad Type', ref: 'x' }],
    [{ type: 'https', ref: '' }],
    [{ type: 'sia', ref: 'has space' }],
    [{ type: 'sia', ref: 'x', extra: 1 }],
  ])('refuses malformed source %j', (src) => {
    const d = minimal();
    d.builds[0].shards[0].sources = [src];
    expect(errPath(() => validateManifest(d))).toMatch(/^builds\[0\]\.shards\[0\]\.sources\[0\]/);
  });

  it('refuses more than 16 sources', () => {
    const d = minimal();
    d.builds[0].shards[0].sources = Array.from({ length: 17 }, () => ({ type: 'sia', ref: 'x' }));
    expect(errPath(() => validateManifest(d))).toBe('builds[0].shards[0].sources');
  });

  it('refuses a wrong schema', () => {
    const d = minimal();
    d.schema = 'modelhub.manifest/2';
    expect(errPath(() => validateManifest(d))).toBe('schema');
  });

  it('refuses unknown keys at top level and nested', () => {
    expect(errPath(() => validateManifest({ ...minimal(), extra: 1 }))).toBe('manifest');
    const d = minimal();
    d.builds[0].shards[0].extra = 1;
    expect(errPath(() => validateManifest(d))).toBe('builds[0].shards[0]');
    const r = full();
    r.readme.extra = 'x';
    expect(errPath(() => validateManifest(r))).toBe('readme');
  });

  it('allows readme.content added by modelhub pin', () => {
    const d = full();
    d.readme.content = '# demo\n';
    expect(() => validateManifest(d)).not.toThrow();
    d.readme.content = 5;
    expect(errPath(() => validateManifest(d))).toBe('readme.content');
  });

  it.each([
    ['builds[0].shards[0].sha256', (d: any) => (d.builds[0].shards[0].sha256 = 'ABCDEF' + '0'.repeat(58))],
    ['builds[0].shards[0].sha256', (d: any) => (d.builds[0].shards[0].sha256 = '0'.repeat(63))],
    ['builds[0].sha256', (d: any) => (d.builds[0].sha256 = 'z'.repeat(64))],
    ['readme.sha256', (d: any) => (d.readme = { uri: 'README.md', sha256: 'Z'.repeat(64) })],
    ['mergeParents[0]', (d: any) => (d.mergeParents = ['0x' + 'AB'.repeat(32)])],
    ['mergeParents[0]', (d: any) => (d.mergeParents = ['0x1234'])],
    ['builds[0].bittorrent.infoHash', (d: any) => (d.builds[0].bittorrent = { infoHash: 'c'.repeat(39) })],
  ])('refuses a bad hash at %s', (path, mutate) => {
    const d = minimal();
    mutate(d);
    expect(errPath(() => validateManifest(d))).toBe(path);
  });

  it('refuses an index gap', () => {
    const d = minimal();
    d.builds[0].shards.push({ index: 2, path: 'n.gguf', sizeBytes: 0, sha256: ABC, sources: [] });
    expect(errPath(() => validateManifest(d))).toBe('builds[0].shards[1].index');
  });

  it.each(['/abs/m.gguf', '../m.gguf', 'a/./m.gguf', 'a//m.gguf', 'a\\m.gguf', 'c:m.gguf', 'a/\x01', '', 'x'.repeat(256)])(
    'refuses unsafe path %j',
    (p) => {
      const d = minimal();
      d.builds[0].shards[0].path = p;
      expect(errPath(() => validateManifest(d))).toBe('builds[0].shards[0].path');
    },
  );

  it('accepts a nested relative path', () => {
    expect(validateRelativePath('dir/sub dir/m.gguf')).toBe('dir/sub dir/m.gguf');
  });

  it('refuses an empty bittorrent object', () => {
    const d = minimal();
    d.builds[0].bittorrent = {};
    expect(errPath(() => validateManifest(d))).toBe('builds[0].bittorrent');
  });

  it('refuses a duplicate build id', () => {
    const d = minimal();
    d.builds.push(structuredClone(d.builds[0]));
    expect(errPath(() => validateManifest(d))).toBe('builds[1].id');
  });

  it.each([
    ['builds[0].sizeBytes', (d: any) => (d.builds[0].sizeBytes = 4)],
    ['builds[0].sizeBytes', (d: any) => (d.builds[0].sizeBytes = true)],
    ['builds[0].shards[0].sizeBytes', (d: any) => (d.builds[0].shards[0].sizeBytes = 1.5)],
    ['builds[0].shards', (d: any) => (d.builds[0].shards = [])],
    ['builds', (d: any) => (d.builds = [])],
    ['builds[0].id', (d: any) => (d.builds[0].id = 'Bad Id')],
    ['name', (d: any) => (d.name = '-bad-name')],
    ['hardware.accelerators', (d: any) => (d.hardware.accelerators = ['cuda', 'cuda'])],
    ['hardware.minRamGb', (d: any) => (d.hardware.minRamGb = -1)],
    ['hardware', (d: any) => delete d.hardware.notes],
    ['builds[0].shards[1].path', (d: any) => {
      d.builds[0].shards.push({ ...d.builds[0].shards[0], index: 1, sizeBytes: 0 });
    }],
  ])('refuses structural violation at %s', (path, mutate) => {
    const d = minimal();
    mutate(d);
    expect(errPath(() => validateManifest(d))).toBe(path);
  });

  it('enforces the build and shard count limits', () => {
    const d = minimal();
    d.builds = Array.from({ length: 257 }, (_, i) => ({ ...d.builds[0], id: `b${i}` }));
    expect(errPath(() => validateManifest(d))).toBe('builds');
    d.builds = d.builds.slice(0, 256);
    expect(() => validateManifest(d)).not.toThrow();
  });
});

describe('parseManifestBytes', () => {
  const parse = (json: string) => parseManifestBytes(new TextEncoder().encode(json));

  it.each([
    ['top level', '"name":"demo-model"', '"name":"wrong","name":"demo-model"'],
    ['hardware', '"minRamGb":16', '"minRamGb":1,"minRamGb":16'],
    ['link', '"rel":"homepage"', '"rel":"other","rel":"homepage"'],
    ['readme', '"uri":"README.md"', '"uri":"OTHER.md","uri":"README.md"'],
    ['build', '"format":"gguf"', '"format":"safetensors","format":"gguf"'],
    ['bittorrent', '"infoHash":"' + 'c'.repeat(40) + '"', '"infoHash":"' + 'b'.repeat(40) + '","infoHash":"' + 'c'.repeat(40) + '"'],
    ['shard', '"path":"m.gguf"', '"path":"n.gguf","path":"m.gguf"'],
    ['source', '"type":"https"', '"type":"sia","type":"https"'],
  ])('rejects duplicate keys in %s before returning a manifest', (_level, original, duplicate) => {
    const d = full();
    d.builds[0].shards[0].sources = [{ type: 'https', ref: 'https://example.invalid/test-only' }];
    const json = JSON.stringify(d);
    expect(json).toContain(original);
    expect(() => parse(json.replace(original, duplicate))).toThrow(/duplicate object key/);
  });

  it.each([
    ['"name":"demo-model"', '"name":"other","na\\u006de":"demo-model"'],
    ['"minRamGb":16', '"minRamGb":1,"\\u006dinRamGb":16'],
    ['"path":"m.gguf"', '"path":"other","pa\\u0074h":"m.gguf"'],
  ])('compares decoded keys (%s)', (original, duplicate) => {
    expect(() => parse(JSON.stringify(full()).replace(original, duplicate))).toThrow(/duplicate object key/);
  });

  it.each([
    String.raw`{"a/b":1,"a\/b":2}`,
    String.raw`{"a\"b":1,"a\u0022b":2}`,
    String.raw`{"a\\b":1,"a\u005cb":2}`,
    String.raw`{"😀":1,"\ud83d\ude00":2}`,
    String.raw`{"__proto__":{},"__proto__":{}}`,
    String.raw`{"unknown":[{"nested":1,"nested":2}]}`,
  ])('rejects duplicates even in unknown objects: %s', (json) => {
    expect(() => parse(json)).toThrow(/duplicate object key/);
  });

  it('allows repeated names in separate objects and quoted key-like text in values', () => {
    const d = full();
    d.links.push({ rel: 'homepage', href: 'https://example.invalid/second' });
    d.builds[0].shards[0].sources = [
      { type: 'https', ref: 'https://example.invalid/one' },
      { type: 'https', ref: 'https://example.invalid/two' },
    ];
    d.hardware.notes = String.raw`quoted "name": "x", "name": "y"; slash \\; braces } ] {`;
    d.readme.content = 'README with "quotes", \\backslashes,\nUnicode héllo 😀\tand control \u0000';
    d.readme.sha256 = H(d.readme.content);
    const m = parse(JSON.stringify(d));
    expect(m).toEqual(d);
    expect(readmeText(m)).toBe(d.readme.content);
  });

  it.each([
    '', ' ', '{', '[', '{"a"}', '{"a":}', '{"a":1,}', '[1,]', '[,1]',
    '{"a":1 "b":2}', '[1 2]', '{a:1}', "{'a':1}",
    '{"a":undefined}', '{"a":NaN}', '{"a":Infinity}',
    '{"a":01}', '{"a":+1}', '{"a":.1}', '{"a":1.}', '{"a":1e}', '{"a":1e+}', '{"a":-}',
    '{"a":truefalse}', '{}{}', '{} trailing', '{} /* comment */', '\uFEFF{}', '\u00a0{}',
    String.raw`{"a":"\x41"}`, String.raw`{"a":"\u123x"}`, String.raw`{"a":"\u123"}`,
    String.raw`{"a":"unterminated}`, '{"a":"trailing\\', '{"a":"raw\nnewline"}',
  ])('rejects malformed JSON with a ManifestError: %j', (json) => {
    expect(errPath(() => parse(json))).toBe('manifest');
    expect(() => parse(json)).toThrow(/not valid JSON/);
  });

  it('bounds hostile nesting before the JavaScript stack can overflow', () => {
    expect(() => parse('['.repeat(65) + '0' + ']'.repeat(65))).toThrow(/nesting exceeds 64/);
    expect(() => parse('{"unknown":'.repeat(65) + '0' + '}'.repeat(65))).toThrow(/nesting exceeds 64/);
  });

  it('accepts JSON numeric notation without coercing strings or booleans', () => {
    const json = JSON.stringify(minimal()).replaceAll('"sizeBytes":3', '"sizeBytes":3.0e+0');
    expect(parse(json).builds[0]!.sizeBytes).toBe(3);
    for (const value of ['"3"', 'true', 'null', '1e400', '9007199254740992']) {
      expect(errPath(() => parse(json.replaceAll('3.0e+0', value)))).toBe('builds[0].sizeBytes');
    }
  });

  it('accepts the largest safe integer size and rejects larger sizes', () => {
    const d = minimal();
    d.builds[0].sizeBytes = Number.MAX_SAFE_INTEGER;
    d.builds[0].shards[0].sizeBytes = Number.MAX_SAFE_INTEGER;
    expect(parseManifestBytes(bytes(d)).builds[0]!.sizeBytes).toBe(Number.MAX_SAFE_INTEGER);
    d.builds[0].sizeBytes++;
    expect(() => parseManifestBytes(bytes(d))).toThrow(/too large to represent exactly/);
  });

  it('counts UTF-8 bytes rather than characters at both size boundaries', () => {
    const d = minimal();
    d.hardware.notes = 'é😀';
    const exact = padded(d, MAX_MANIFEST_BYTES);
    expect(exact.byteLength).toBe(MAX_MANIFEST_BYTES);
    expect(parseManifestBytes(exact).hardware.notes).toBe('é😀');
    expect(() => parseManifestBytes(padded(d, MAX_MANIFEST_BYTES + 1))).toThrow(/limit is 1048576/);
  });

  it('parses the minimal fixture', () => {
    expect(parseManifestBytes(bytes(minimal())).name).toBe('demo-model');
  });

  it('accepts exactly 1 MiB and refuses one byte more', () => {
    expect(() => parseManifestBytes(padded(minimal(), MAX_MANIFEST_BYTES))).not.toThrow();
    const over = padded(minimal(), MAX_MANIFEST_BYTES + 1);
    expect(over.byteLength).toBe(MAX_MANIFEST_BYTES + 1);
    expect(() => parseManifestBytes(over)).toThrow(/limit is 1048576/);
  });

  it('refuses oversized input before decoding it', () => {
    const big = new Uint8Array(MAX_MANIFEST_BYTES + 1).fill(0xff); // invalid UTF-8
    expect(() => parseManifestBytes(big)).toThrow(/limit/);
  });

  it('refuses invalid UTF-8, invalid JSON and another schema', () => {
    expect(() => parseManifestBytes(new Uint8Array([0x7b, 0xff, 0x7d]))).toThrow(/UTF-8/);
    expect(() => parseManifestBytes(new TextEncoder().encode('{'))).toThrow(/JSON/);
    expect(errPath(() => parseManifestBytes(bytes({ ...minimal(), schema: 'other/1' })))).toBe('schema');
  });
});

describe('readmeText', () => {
  it('returns content only when its hash matches', () => {
    const d = full();
    expect(readmeText(validateManifest(d))).toBeUndefined();
    d.readme.content = '# demo\n';
    expect(readmeText(validateManifest(d))).toBe('# demo\n');
    d.readme.content = '# demo\r\n';
    expect(readmeText(validateManifest(d))).toBeUndefined();
    expect(readmeText(validateManifest(minimal()))).toBeUndefined();
  });

  it('hashes non-ASCII text as UTF-8', () => {
    const d = full();
    d.readme = { uri: 'README.md', sha256: H('héllo ✓'), content: 'héllo ✓' };
    expect(readmeText(validateManifest(d))).toBe('héllo ✓');
  });
});

describe('parseImmutableId', () => {
  it.each([
    [CIDV1, 'ipfs'],
    [`ipfs://${CIDV1}`, 'ipfs'],
    [CIDV0, 'ipfs'],
    ['A'.repeat(43), 'arweave'],
    ['ar://' + 'A'.repeat(43), 'arweave'],
  ])('accepts %s', (v, kind) => {
    expect(parseImmutableId(v).kind).toBe(kind);
  });

  it.each([
    '',
    'ipns://k51qzi5uqu5dh',
    `https://ipfs.io/ipfs/${CIDV1}`,
    `IPFS://${CIDV1}`,
    CIDV1.toUpperCase().replace(/^B/, 'b'), // non-canonical mixed case
    'A'.repeat(42) + 'B', // non-canonical arweave padding bits
    `${CIDV1}/path`,
    'not-a-cid',
    'x'.repeat(129),
    42,
  ])('refuses %j', (v) => {
    expect(isImmutableId(v)).toBe(false);
  });
});
