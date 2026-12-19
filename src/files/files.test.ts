import { afterEach, describe, expect, it, vi } from 'vitest';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import {
  MAX_BROWSER_HASH_BYTES,
  canHashInBrowser,
  copyText,
  describeSource,
  formatBytes,
  hashFile,
  magnetLinks,
  safeHref,
  shellQuote,
  verifyCommand,
  type FileBuild,
  type HashableBlob,
} from './index';

const V1 = 'C12FE1C06BBA254A9DC9F519B335AA7C1367A88A';
const V2 = 'a'.repeat(64);
const CID_V1 = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi';
const CID_V0 = 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG';
const AR_ID = 'bNbA3TEQVL60xlgCcqdz4ZPHFZ711cZ3hmkpGttDt_U';
const gateways = { ipfsGatewayUrl: 'https://ipfs.io/ipfs/', arweaveGatewayUrl: 'https://arweave.net' };

function build(bittorrent?: FileBuild['bittorrent']): FileBuild {
  return { id: 'b', format: 'gguf', sizeBytes: 1, sha256: '0'.repeat(64), shards: [], bittorrent };
}

function chunkedBlob(chunks: Uint8Array[], size?: number): HashableBlob & { pulls: number } {
  const total = chunks.reduce((n, c) => n + c.byteLength, 0);
  const blob = {
    size: size ?? total,
    pulls: 0,
    stream() {
      let i = 0;
      return new ReadableStream<Uint8Array>({
        pull(controller) {
          blob.pulls += 1;
          if (i < chunks.length) controller.enqueue(chunks[i++]);
          else controller.close();
        },
      });
    },
  };
  return blob;
}

describe('magnetLinks', () => {
  it('builds v1 and v2 links with an encoded dn', () => {
    const links = magnetLinks(build({ infoHash: V1, infoHashV2: V2 }), 'my model & co/1');
    expect(links).toEqual([
      { version: 'v1', infoHash: V1.toLowerCase(), uri: `magnet:?xt=urn:btih:${V1.toLowerCase()}&dn=my%20model%20%26%20co%2F1` },
      { version: 'v2', infoHash: V2, uri: `magnet:?xt=urn:btmh:1220${V2}&dn=my%20model%20%26%20co%2F1` },
    ]);
  });
  it('gives none for absent or malformed hashes', () => {
    expect(magnetLinks(build(), 'x')).toEqual([]);
    expect(magnetLinks(build({}), 'x')).toEqual([]);
    expect(magnetLinks(build({ infoHash: 'zz'.repeat(20), infoHashV2: V1 }), 'x')).toEqual([]);
    expect(magnetLinks(build({ infoHash: `${V1}&tr=http://evil` }), 'x')).toEqual([]);
    expect(magnetLinks(build({ infoHash: 42 as unknown as string }), 'x')).toEqual([]);
  });
});

describe('describeSource', () => {
  it('links IPFS CIDs (bare, ipfs://, with path) through the gateway', () => {
    expect(describeSource({ type: 'ipfs', ref: CID_V1 }, gateways)).toEqual({
      type: 'ipfs', label: 'IPFS', text: CID_V1, href: `https://ipfs.io/ipfs/${CID_V1}`, unverifiedMirror: false,
    });
    expect(describeSource({ type: 'ipfs', ref: `ipfs://${CID_V0}/model.gguf` }, gateways).href).toBe(
      `https://ipfs.io/ipfs/${CID_V0}/model.gguf`,
    );
  });
  it('links Arweave ids, adding the gateway slash', () => {
    expect(describeSource({ type: 'arweave', ref: AR_ID }, gateways).href).toBe(`https://arweave.net/${AR_ID}`);
    expect(describeSource({ type: 'arweave', ref: `ar://${AR_ID}` }, gateways).href).toBe(`https://arweave.net/${AR_ID}`);
  });
  it('links https URLs only', () => {
    expect(describeSource({ type: 'https', ref: 'https://example.org/a.bin' }, gateways).href).toBe('https://example.org/a.bin');
    expect(describeSource({ type: 'https', ref: 'http://example.org/a.bin' }, gateways).href).toBeNull();
    expect(describeSource({ type: 'https', ref: 'https://user:pw@example.org/' }, gateways).href).toBeNull();
    expect(describeSource({ type: 'https', ref: 'not a url' }, gateways).href).toBeNull();
  });
  it('turns bittorrent hashes and magnet URIs into canonical magnets', () => {
    expect(describeSource({ type: 'bittorrent-v1', ref: V1 }, gateways).href).toBe(`magnet:?xt=urn:btih:${V1.toLowerCase()}`);
    expect(describeSource({ type: 'bittorrent-v2', ref: V2 }, gateways).href).toBe(`magnet:?xt=urn:btmh:1220${V2}`);
    expect(describeSource({ type: 'bittorrent-v2', ref: `1220${V2}` }, gateways).href).toBe(`magnet:?xt=urn:btmh:1220${V2}`);
    expect(
      describeSource({ type: 'bittorrent-v1', ref: `magnet:?xt=urn:btih:${V1}&dn=a%20b&tr=https://t.example/x` }, gateways).href,
    ).toBe(`magnet:?xt=urn:btih:${V1.toLowerCase()}&dn=a%20b`);
    expect(describeSource({ type: 'bittorrent-v2', ref: `magnet:?xt=urn:btmh:1220${V2}` }, gateways).href).toBe(
      `magnet:?xt=urn:btmh:1220${V2}`,
    );
    expect(describeSource({ type: 'bittorrent-v1', ref: 'magnet:?xt=urn:btih:nothex' }, gateways).href).toBeNull();
    expect(describeSource({ type: 'bittorrent-v2', ref: V1 }, gateways).href).toBeNull();
  });
  it('shows filecoin, sia, swarm and walrus as text only', () => {
    for (const type of ['filecoin', 'sia', 'swarm', 'walrus']) {
      const d = describeSource({ type, ref: 'https://example.org/x' }, gateways);
      expect(d.href).toBeNull();
      expect(d.unverifiedMirror).toBe(false);
      expect(d.text).toBe('https://example.org/x');
    }
  });
  it('marks unknown types as unverified mirrors without a link', () => {
    expect(describeSource({ type: 'gdrive', ref: 'https://example.org/x' }, gateways)).toEqual({
      type: 'gdrive', label: 'unverified mirror', text: 'https://example.org/x', href: null, unverifiedMirror: true,
    });
  });
  it('never emits a hostile href', () => {
    const hostile = [
      'javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,<script>1</script>', 'blob:https://x/y',
      'http://example.org', ' javascript:alert(1)', `${CID_V1}/../../evil`, `${CID_V1}?x=1`, `${CID_V1}#x`,
      `ipfs://${CID_V1}/%2e%2e/x`, 'Qm', `${AR_ID}x`, `${AR_ID}/..`, 'magnet:?xt=urn:btih:javascript:alert(1)',
      `https://a.example/\u0000`, '//evil.example/x', 'vbscript:x', '', 'file:///etc/passwd',
    ];
    const types = ['ipfs', 'arweave', 'https', 'bittorrent-v1', 'bittorrent-v2', 'filecoin', 'sia', 'swarm', 'walrus', 'other'];
    for (const ref of hostile) {
      for (const type of types) {
        const { href } = describeSource({ type, ref }, gateways);
        if (href !== null) expect(href).toMatch(/^(https:\/\/|magnet:\?xt=urn:bt(ih|mh):)/);
        expect(href ?? '').not.toMatch(/^(javascript|data|blob|http):/i);
      }
    }
    expect(describeSource({ type: 'ipfs', ref: `${CID_V1}/%2e%2e/x` }, gateways).href).toBeNull();
    expect(describeSource({ type: 'ipfs', ref: `${CID_V1}/../x` }, gateways).href).toBeNull();
  });
  it('gives no link through an unsafe gateway', () => {
    const bad = { ipfsGatewayUrl: 'http://ipfs.io/ipfs/', arweaveGatewayUrl: 'javascript:alert(1)//' };
    expect(describeSource({ type: 'ipfs', ref: CID_V1 }, bad).href).toBeNull();
    expect(describeSource({ type: 'arweave', ref: AR_ID }, bad).href).toBeNull();
  });
  it('safeHref allows only https and magnet', () => {
    expect(safeHref('https://a.example/')).toBe('https://a.example/');
    expect(safeHref('magnet:?xt=urn:btih:x')).toBe('magnet:?xt=urn:btih:x');
    for (const h of ['http://a', 'data:,x', 'blob:https://a/b', 'javascript:1', 'ftp://a']) expect(safeHref(h)).toBeNull();
  });
});

describe('formatBytes', () => {
  it('formats with IEC units', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1023)).toBe('1023 B');
    expect(formatBytes(1024)).toBe('1 KiB');
    expect(formatBytes(1536)).toBe('1.5 KiB');
    expect(formatBytes(5 * 1024 ** 3)).toBe('5 GiB');
    expect(formatBytes(123.4 * 1024 ** 2)).toBe('123 MiB');
    expect(formatBytes(2n ** 40n)).toBe('1 TiB');
  });
  it('handles bad input', () => {
    expect(formatBytes(-1)).toBe('unknown size');
    expect(formatBytes(Number.NaN)).toBe('unknown size');
    expect(formatBytes(Number.POSITIVE_INFINITY)).toBe('unknown size');
  });
});

describe('canHashInBrowser', () => {
  it('is true strictly below 2 GB', () => {
    expect(MAX_BROWSER_HASH_BYTES).toBe(2_000_000_000);
    expect(canHashInBrowser(0)).toBe(true);
    expect(canHashInBrowser(MAX_BROWSER_HASH_BYTES - 1)).toBe(true);
    expect(canHashInBrowser(MAX_BROWSER_HASH_BYTES)).toBe(false);
    expect(canHashInBrowser(MAX_BROWSER_HASH_BYTES + 1)).toBe(false);
    expect(canHashInBrowser(-1)).toBe(false);
    expect(canHashInBrowser(Number.NaN)).toBe(false);
  });
});

describe('hashFile', () => {
  const data = new TextEncoder().encode('hello modelhub, chunk by chunk');
  const chunks = [data.slice(0, 5), data.slice(5, 6), new Uint8Array(0), data.slice(6, 20), data.slice(20)];
  const expected = bytesToHex(sha256(data));

  it('hashes a chunked stream and reports progress', async () => {
    const progress: number[] = [];
    const blob = chunkedBlob(chunks);
    const result = await hashFile(blob, {
      expectedSha256: `sha256:${expected.toUpperCase()}`,
      expectedSize: data.byteLength,
      onProgress: (n, total) => {
        expect(total).toBe(data.byteLength);
        progress.push(n);
      },
    });
    expect(result).toEqual({ sha256: expected, sizeMatches: true, hashMatches: true });
    expect(progress).toEqual([5, 6, 20, data.byteLength]);
    expect(blob.pulls).toBeGreaterThanOrEqual(chunks.length);
  });
  it('reports a wrong size and a wrong hash', async () => {
    const result = await hashFile(chunkedBlob(chunks), { expectedSha256: '0'.repeat(64), expectedSize: data.byteLength + 1 });
    expect(result).toEqual({ sha256: expected, sizeMatches: false, hashMatches: false });
  });
  it('detects a stream shorter than the declared size', async () => {
    const result = await hashFile(chunkedBlob(chunks, data.byteLength + 3), {
      expectedSha256: expected,
      expectedSize: data.byteLength + 3,
    });
    expect(result.sizeMatches).toBe(false);
    expect(result.hashMatches).toBe(true);
  });
  it('treats a malformed expected hash as a mismatch', async () => {
    const result = await hashFile(chunkedBlob(chunks), { expectedSha256: 'abc', expectedSize: data.byteLength });
    expect(result.hashMatches).toBe(false);
  });
  it('works with a real Blob', async () => {
    const blob = new Blob([data]);
    if (typeof blob.stream !== 'function') return;
    const result = await hashFile(blob as HashableBlob, { expectedSha256: expected, expectedSize: data.byteLength });
    expect(result.hashMatches).toBe(true);
  });
  it.each([2_000_000_000, 2_000_000_001])('refuses %i declared bytes before opening the stream', async (size) => {
    const stream = vi.fn<HashableBlob['stream']>();
    await expect(hashFile({ size, stream }, { expectedSha256: expected, expectedSize: size })).rejects.toThrow(RangeError);
    expect(stream).not.toHaveBeenCalled();
  });
  it.each([2_000_000_000, 2_000_000_001])('cancels an understated stream at %i cumulative bytes', async (total) => {
    // Simulate only the final chunk's byte count. Neither chunk alone reaches the limit.
    const last = new Uint8Array(1);
    Object.defineProperty(last, 'byteLength', { value: total - data.byteLength });
    const pending = [data, last];
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        const chunk = pending.shift();
        if (chunk) controller.enqueue(chunk);
        else controller.close();
      },
      cancel,
    }, { highWaterMark: 0 });
    const onProgress = vi.fn();
    const blob = { size: data.byteLength, stream: () => stream };
    await expect(hashFile(blob, { expectedSha256: expected, expectedSize: blob.size, onProgress }))
      .rejects.toThrow(RangeError);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(stream.locked).toBe(false);
    expect(onProgress.mock.calls).toEqual([[data.byteLength, blob.size]]);
  });
  it('accepts a stand-in just under the limit', async () => {
    const blob = chunkedBlob(chunks, MAX_BROWSER_HASH_BYTES - 1);
    const result = await hashFile(blob, { expectedSha256: expected, expectedSize: MAX_BROWSER_HASH_BYTES - 1 });
    expect(result.hashMatches).toBe(true);
    expect(result.sizeMatches).toBe(false);
  });
  it('rejects when already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const blob = chunkedBlob(chunks);
    await expect(
      hashFile(blob, { expectedSha256: expected, expectedSize: data.byteLength, signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(blob.pulls).toBe(0);
  });
  it('aborts mid-stream and cancels the reader', async () => {
    const controller = new AbortController();
    let cancelled = false;
    let sent = 0;
    const blob: HashableBlob = {
      size: 1000,
      stream: () =>
        new ReadableStream<Uint8Array>({
          pull(c) {
            sent += 1;
            c.enqueue(new Uint8Array(10));
          },
          cancel() {
            cancelled = true;
          },
        }),
    };
    const promise = hashFile(blob, {
      expectedSha256: expected,
      expectedSize: 1000,
      signal: controller.signal,
      onProgress: (n) => {
        if (n >= 30) controller.abort();
      },
    });
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
    expect(cancelled).toBe(true);
    expect(sent).toBeLessThan(10);
  });
});

describe('verifyCommand', () => {
  it('leaves plain paths bare', () => {
    expect(verifyCommand('manifest.json', './models/llama-3')).toBe('modelhub-cli manifest verify manifest.json ./models/llama-3');
  });
  it('quotes spaces, quotes and shell metacharacters', () => {
    expect(verifyCommand('my manifest.json', "it's $(rm -rf ~)`x`;|&")).toBe(
      `modelhub-cli manifest verify 'my manifest.json' 'it'\\''s $(rm -rf ~)\`x\`;|&'`,
    );
    expect(shellQuote('')).toBe("''");
    expect(shellQuote('a\nb')).toBe("'a\nb'");
  });
  it('keeps arguments from being read as options', () => {
    expect(verifyCommand('--help', '-rf dir')).toBe("modelhub-cli manifest verify ./--help './-rf dir'");
    expect(() => shellQuote('a\u0000b')).toThrow();
  });
});

describe('copyText', () => {
  const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  afterEach(() => {
    if (original) Object.defineProperty(navigator, 'clipboard', original);
    else delete (navigator as { clipboard?: unknown }).clipboard;
  });
  function setClipboard(value: unknown) {
    Object.defineProperty(navigator, 'clipboard', { value, configurable: true });
  }
  it('writes through navigator.clipboard', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setClipboard({ writeText });
    await expect(copyText('abc')).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith('abc');
  });
  it('resolves false when unavailable or refused', async () => {
    setClipboard(undefined);
    await expect(copyText('abc')).resolves.toBe(false);
    setClipboard({ writeText: vi.fn().mockRejectedValue(new Error('denied')) });
    await expect(copyText('abc')).resolves.toBe(false);
  });
});
