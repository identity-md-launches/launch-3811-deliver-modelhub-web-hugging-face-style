/**
 * Regression tests for the findings answered in .imd-responses.json (revision 2).
 * Each block names the finding it covers.
 */
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import App from '../src/App';
import { verifyCommand } from '../src/files';
import { parseManifestBytes, readmeText, sha256HexOfText } from '../src/manifest';
import { loadRuntimeSettings, readUrlOverrides, SETTINGS_STORAGE_KEY } from '../src/settings';
import { openCache } from '../src/storage';
import { matches } from '../src/views/explorer/model';
import type { RepoRow } from '../src/data';
import { buildFixtures, IDS, OWNERS, testSettings, type Fixtures } from './e2e/fixtures';
import './patience';

let fx: Fixtures;
let sequence = 0;
beforeAll(async () => { fx = await buildFixtures(); });
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
});

async function renderAt(hash: string, rpc: { chainId?: number } = {}, settings = testSettings) {
  window.history.replaceState(null, '', `/ipfs/bafy-test/index.html${hash}`);
  const cache = await openCache({ name: `revision-${(sequence += 1)}` });
  render(<App transport={fx.rpc(rpc)} fetch={fx.gateway()} cache={cache} settings={settings} />);
}

const text = (readme?: string) => readme ?? '# Tiny\n\nHello.\n';
function manifest(overrides: Record<string, unknown> = {}, build: Record<string, unknown> = {}) {
  return {
    schema: 'modelhub.manifest/1', name: 'acme/tiny-llama', license: 'mit', links: [{ rel: 'homepage', href: 'https://example.org' }],
    hardware: { minRamGb: null, minVramGb: null, accelerators: [], notes: '' },
    builds: [{
      id: 'gguf-q4', format: 'gguf', quantization: 'Q4_K_M', sizeBytes: 11, sha256: 'a'.repeat(64),
      shards: [{ index: 0, path: 'model.gguf', sizeBytes: 11, sha256: 'b'.repeat(64), sources: [{ type: 'https', ref: 'https://example.org/m' }] }],
      ...build,
    }],
    ...overrides,
  };
}
const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

describe('2440dd86 manifest validator parity', () => {
  it('accepts CLI output with null minRamGb and no readme or mergeParents', () => {
    expect(parseManifestBytes(bytes(manifest())).name).toBe('acme/tiny-llama');
  });
  it('rejects a build whose sizeBytes differs from the shard total', () => {
    expect(() => parseManifestBytes(bytes(manifest({}, { sizeBytes: 12 })))).toThrow(/shards sum to 11/);
  });
  it('rejects a non-contiguous shard index and a duplicate key', () => {
    const bad = manifest();
    (bad.builds[0]!.shards[0] as { index: number }).index = 1;
    expect(() => parseManifestBytes(bytes(bad))).toThrow(/index/);
    const dup = new TextEncoder().encode(JSON.stringify(manifest()).replace('"license":"mit"', '"license":"mit","license":"x"'));
    expect(() => parseManifestBytes(dup)).toThrow(/duplicate/i);
  });
});

describe('f263a69d CLI-pinned README', () => {
  it('shows embedded readme.content only when its SHA-256 matches', () => {
    const m = parseManifestBytes(bytes(manifest({ readme: { uri: 'README.md', sha256: sha256HexOfText(text()), content: text() } })));
    expect(readmeText(m)).toBe(text());
    const wrong = parseManifestBytes(bytes(manifest({ readme: { uri: 'README.md', sha256: 'c'.repeat(64), content: text() } })));
    expect(readmeText(wrong)).toBeUndefined();
  });
});

describe('ec458bec verify command', () => {
  it('names a local manifest file and a model directory', () => {
    expect(verifyCommand('/path/to/manifest.json', '/path/to/model-directory'))
      .toBe('modelhub-cli manifest verify /path/to/manifest.json /path/to/model-directory');
  });
});

describe('3eeb2aee format and quantization match one build', () => {
  it('does not combine two different builds', () => {
    const m = parseManifestBytes(bytes(manifest({}, {})));
    const two = { ...m, builds: [m.builds[0]!, { ...m.builds[0]!, id: 'st-q8', format: 'safetensors', quantization: 'Q8_0' }] };
    const row = { repo: { relation: 0 }, manifest: { ok: true, manifest: two } } as unknown as RepoRow;
    expect(matches(row, { format: 'gguf', quant: 'Q8_0' })).toBe(false);
    expect(matches(row, { format: 'safetensors', quant: 'Q8_0' })).toBe(true);
  });
});

describe('9d9e56ec wrong-chain RPC', () => {
  it('shows the chain the RPC returned and lists no registry rows', async () => {
    await renderAt('#/', { chainId: 1 });
    expect(await screen.findAllByText('This RPC returned chain 1. Choose an Ethereum Sepolia RPC in Settings.')).not.toHaveLength(0);
    expect(screen.getByRole('link', { name: /Wrong chain/ })).toBeTruthy();
    expect(document.body.textContent).not.toContain('alpha-base');
  });
  it('labels a Sepolia RPC only after eth_chainId answers 11155111', async () => {
    await renderAt('#/');
    expect(await screen.findByRole('link', { name: /Sepolia\s*11155111/ })).toBeTruthy();
  });
});

describe('1ba8f870 slug identity rows', () => {
  it('puts registry: ownerless and the full owner address beside each lineage slug', async () => {
    await renderAt(`#/model/${IDS.repoB}`);
    const lineage = await screen.findByRole('region', { name: 'Lineage' });
    await waitFor(() => expect(within(lineage).getAllByText(/alpha-base/).length).toBeGreaterThan(0));
    const rows = lineage.querySelectorAll('.ui-slug-with-owner');
    expect(rows.length).toBeGreaterThan(0);
    rows.forEach(row => expect(row.textContent).toContain('registry: ownerless'));
    expect(lineage.textContent).toContain(OWNERS.alpha);
  });
  it('shows every explorer slug with the label and the 42-character owner', async () => {
    await renderAt('#/');
    await screen.findAllByText(/alpha-base/);
    const rows = document.querySelectorAll('.explorer-card .ui-slug-with-owner');
    expect(rows.length).toBeGreaterThan(1);
    rows.forEach(row => {
      expect(row.textContent).toContain('registry: ownerless');
      expect(row.textContent).toMatch(/0x[0-9a-fA-F]{40}/);
    });
  });
});

describe('0620505 commit-specific card', () => {
  it('uses the selected commit manifest, not the head one', async () => {
    await renderAt(`#/model/${IDS.repoA}?commit=${IDS.commitA1}`);
    expect(await screen.findByText('release 0.1')).toBeTruthy();
    expect(screen.queryByText('release 0.2')).toBeNull();
  });
  it('refuses a commit from another repository', async () => {
    await renderAt(`#/model/${IDS.repoA}?commit=${IDS.commitB1}`);
    expect(await screen.findByText(/Commit belongs to another repository/)).toBeTruthy();
  });
});

describe('45247bc4 skip link', () => {
  it('focuses main without changing the route hash', async () => {
    await renderAt('#/?relation=BASE');
    const skip = screen.getByRole('link', { name: 'Skip to content' });
    fireEvent.click(skip);
    expect(window.location.hash).toBe('#/?relation=BASE');
    expect(document.activeElement?.id).toBe('main');
    expect(screen.queryByText('Page not found')).toBeNull();
  });
});

describe('13a37a49 navigation during a pending read', () => {
  it('keeps Settings when the model read finishes later', async () => {
    await renderAt(`#/model/${IDS.repoA}`);
    window.location.hash = '#/settings';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(await screen.findByRole('heading', { name: 'Network settings' })).toBeTruthy();
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(screen.getByRole('heading', { name: 'Network settings' })).toBeTruthy();
    expect(screen.queryByText('Commit history')).toBeNull();
  });
});

describe('runtime overrides', () => {
  it('reads ?rpc= and friends from the page URL and refuses invalid values', () => {
    expect(readUrlOverrides('?rpc=https://rpc.example/x&registry=0x0000000000000000000000000000000000000001'))
      .toEqual({ rpcUrl: 'https://rpc.example/x', modelRegistryAddress: '0x0000000000000000000000000000000000000001' });
    const ok = loadRuntimeSettings('?ipfs=https://gw.example/ipfs/', window.localStorage);
    expect(ok).toMatchObject({ source: 'url', settings: { ipfsGatewayUrl: 'https://gw.example/ipfs/' } });
    const bad = loadRuntimeSettings('?registry=nope', window.localStorage);
    expect(bad.source).toBe('build');
    expect(bad.error).toMatch(/ModelRegistry address/);
  });
  it('saves settings from the Settings page into this browser', async () => {
    await renderAt('#/settings', {}, undefined as never);
    const input = await screen.findByLabelText(/IPFS gateway/);
    fireEvent.change(input, { target: { value: 'https://gw.example/ipfs/' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(await screen.findByText(/Saved\. Reads now use these settings\./)).toBeTruthy();
    expect(JSON.parse(window.localStorage.getItem(SETTINGS_STORAGE_KEY)!).ipfsGatewayUrl).toBe('https://gw.example/ipfs/');
    fireEvent.change(screen.getByLabelText(/Sepolia RPC URL/), { target: { value: 'http://insecure.example' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(await screen.findByText(/must be an absolute HTTPS URL/)).toBeTruthy();
  });
});
