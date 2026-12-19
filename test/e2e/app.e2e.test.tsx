import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import App from '../../src/App';
import { sha256HexOfText } from '../../src/manifest';
import { openCache } from '../../src/storage';
import { buildFixtures, IDS, OWNERS, testSettings, type Fixtures } from './fixtures';
import '../patience';

let fx: Fixtures;
let sequence = 0;

beforeAll(async () => {
  fx = await buildFixtures();
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

/** Each render gets its own IndexedDB database so cached results never leak between tests. */
async function renderAt(hash: string, options: { rpcFail?: boolean; gatewayFail?: boolean } = {}) {
  window.history.replaceState(null, '', `/preview/modelhub/index.html${hash}`);
  const cache = await openCache({ name: `e2e-${(sequence += 1)}` });
  render(
    <App
      transport={fx.rpc({ fail: options.rpcFail })}
      fetch={fx.gateway({ fail: options.gatewayFail })}
      cache={cache}
      settings={testSettings}
    />,
  );
}

const pageText = () => document.body.textContent ?? '';

describe('explorer (#/)', () => {
  it('lists repositories with the registry label and each owner beside its slug', async () => {
    await renderAt('#/');
    expect(await screen.findAllByText(/alpha-base/)).not.toHaveLength(0);
    expect(screen.getAllByText('registry: ownerless').length).toBeGreaterThan(0);
    expect(screen.getByRole('heading', { name: 'Open models, checked on-chain' })).toBeTruthy();
    expect(pageText()).toContain(OWNERS.alpha);
    expect(pageText()).toContain(OWNERS.finetune);
  });

  it('filters by relation from the hash query', async () => {
    await renderAt('#/?relation=FINETUNE');
    expect(await screen.findAllByText(/alpha-finetune/)).not.toHaveLength(0);
    expect(screen.queryByText(/^alpha-base$/)).toBeNull();
  });

  it('looks up an exact slug from the hash query', async () => {
    await renderAt('#/?q=alpha-finetune');
    expect(await screen.findAllByText(/alpha-finetune/)).not.toHaveLength(0);
    expect(screen.queryByText(/^alpha-base$/)).toBeNull();
  });

  it('shows the unverified-manifest state when the gateway fails', async () => {
    await renderAt('#/', { gatewayFail: true });
    expect(await screen.findAllByText(/alpha-base/)).not.toHaveLength(0);
    await waitFor(() => expect(pageText()).toMatch(/Manifest unverified/));
  });

  it('shows a retryable error when the RPC endpoint fails', async () => {
    await renderAt('#/', { rpcFail: true });
    expect(await screen.findAllByText(/Unable to load data/)).not.toHaveLength(0);
    expect(screen.queryByText(/^alpha-base$/)).toBeNull();
  });
});

describe('model card (#/model/<repoId>)', () => {
  it('renders the verified README, lineage, history and the ownerless warnings', async () => {
    await renderAt(`#/model/${IDS.repoA}`);
    expect(await screen.findByText(/Verified README text/)).toBeTruthy();
    expect(await screen.findByText('Commit history')).toBeTruthy();
    expect(screen.getAllByText('registry: ownerless').length).toBeGreaterThan(0);
    expect(await screen.findAllByText(/alpha-finetune/)).not.toHaveLength(0);
    expect(screen.getByText(/a parent never endorses a derivative/)).toBeTruthy();
    expect(screen.getByText(/mergeParents are unverified claims/)).toBeTruthy();
    expect(screen.getAllByText(/slugs are first-come and prove nothing/).length).toBeGreaterThan(0);
    expect(screen.getByText('Maintainer')).toBeTruthy();
    expect(screen.getByText(/role ?epoch/i)).toBeTruthy();
    expect(pageText()).toContain(OWNERS.alpha);
    expect(pageText()).toContain(OWNERS.maintainer);
    expect(pageText()).toContain(IDS.commitA1);
  });

  it('keeps the registry facts but no README when the gateway fails', async () => {
    await renderAt(`#/model/${IDS.repoA}`, { gatewayFail: true });
    expect(await screen.findByText(/could not be verified/)).toBeTruthy();
    expect(pageText()).toContain(OWNERS.alpha);
    expect(screen.queryByText(/Verified README text/)).toBeNull();
  });

  it('shows the pending owner on a repository that has one', async () => {
    await renderAt(`#/model/${IDS.repoB}`);
    expect(await screen.findAllByText(/Pending owner/)).not.toHaveLength(0);
    expect(pageText()).toContain(OWNERS.pending);
  });

  it('selects a commit from the ?commit= deep link', async () => {
    await renderAt(`#/model/${IDS.repoA}?commit=${IDS.commitA1}`);
    expect(await screen.findAllByText(/Selected commit/)).not.toHaveLength(0);
    expect(pageText()).toContain(IDS.commitA1);
  });

  it('shows the RPC failure state', async () => {
    await renderAt(`#/model/${IDS.repoA}`, { rpcFail: true });
    expect(await screen.findAllByText(/Unable to load data|Could not load/)).not.toHaveLength(0);
  });
});

describe('files (#/model/<repoId>/files)', () => {
  it('lists verified builds, magnet links, the sources and the CLI verify command', async () => {
    await renderAt(`#/model/${IDS.repoA}/files`);
    expect(await screen.findByText(/Manifest verified/)).toBeTruthy();
    await waitFor(() => expect(document.querySelector('a[href^="magnet:?xt=urn:btih:"]')).not.toBeNull());
    expect(await screen.findAllByText(/modelhub-cli manifest verify/)).not.toHaveLength(0);
    expect(pageText()).toContain('Q4_K_M');
    expect(screen.getByRole('tab', { name: /q4/ })).toBeTruthy();
    expect(pageText()).toContain(sha256HexOfText('abc'));
    expect(pageText()).toContain('swarm-ref-1');
    expect(pageText()).toMatch(/under 2 GB/);
  });

  it('keeps the selected commit on the links between the model tabs', async () => {
    await renderAt(`#/model/${IDS.repoA}/files?commit=${IDS.commitA1}`);
    const sections = screen.queryByRole('navigation', { name: 'Model sections' })
      ?? await screen.findByRole('navigation', { name: 'Model sections' });
    fireEvent.click(within(sections).getByRole('link', { name: 'Reputation' }));
    await waitFor(() => expect(window.location.hash).toBe(`#/model/${IDS.repoA}/reputation?commit=${IDS.commitA1}`));
    expect(await screen.findByText('No attestations or benchmarks for this commit.')).toBeTruthy();
  });

  it('does not claim verification when the gateway fails', async () => {
    await renderAt(`#/model/${IDS.repoA}/files`, { gatewayFail: true });
    await waitFor(() => expect(pageText()).toMatch(/could not be (verified|retrieved|loaded)|Unable to load/i));
    expect(screen.queryByText(/Manifest verified/)).toBeNull();
  });
});

describe('reputation (#/model/<repoId>/reputation)', () => {
  it('shows the claims warning and the records grouped by registry address', async () => {
    await renderAt(`#/model/${IDS.repoA}/reputation`);
    expect(await screen.findByText(/Anyone can deploy a registry\./)).toBeTruthy();
    expect(await screen.findAllByText(/Claims, not audits|Records are claims/)).not.toHaveLength(0);
    await waitFor(() => expect(pageText()).toContain(OWNERS.registry));
  });

  it('shows the RPC failure state for the reputation tab', async () => {
    await renderAt(`#/model/${IDS.repoA}/reputation`, { rpcFail: true });
    expect(await screen.findAllByText(/Unable to load data|Could not load/)).not.toHaveLength(0);
  });
});

describe('commit route (#/commit/<hash>)', () => {
  it('resolves a commit to its repository and selects it', async () => {
    await renderAt(`#/commit/${IDS.commitA2}`);
    expect(await screen.findAllByText(/alpha-base/)).not.toHaveLength(0);
    expect(await screen.findAllByText(/Selected commit/)).not.toHaveLength(0);
  });
});

describe('staking (#/staking)', () => {
  it('shows the frozen banner, contract roles and supported tokens', async () => {
    await renderAt('#/staking');
    expect(await screen.findByRole('heading', { name: 'Security staking' })).toBeTruthy();
    expect(screen.getByText('Frozen (v1 held): REL-01, same-commit voting, SS-02, SS-06')).toBeTruthy();
    expect(await screen.findByText('Supported tokens (1)')).toBeTruthy();
    expect(await screen.findByText('Dispute threshold')).toBeTruthy();
    expect(pageText()).toContain(OWNERS.treasury);
    expect(pageText()).toContain(OWNERS.resolver);
  });

  it('shows the RPC failure state', async () => {
    await renderAt('#/staking', { rpcFail: true });
    expect(await screen.findAllByText(/Unable to load data|Could not load/)).not.toHaveLength(0);
    expect(screen.getByText('Frozen (v1 held): REL-01, same-commit voting, SS-02, SS-06')).toBeTruthy();
  });
});

describe('navigation and not-found', () => {
  it('moves between views with hash links only', async () => {
    await renderAt('#/');
    const nav = screen.getByRole('navigation', { name: 'Main navigation' });
    fireEvent.click(within(nav).getByRole('link', { name: 'Staking' }));
    await waitFor(() => expect(window.location.hash).toBe('#/staking'));
    expect(await screen.findByRole('heading', { name: 'Security staking' })).toBeTruthy();
    fireEvent.click(within(nav).getByRole('link', { name: 'Explore' }));
    await waitFor(() => expect(window.location.hash).toBe('#/'));
  });

  it('renders the not-found page for unknown paths and malformed ids', async () => {
    await renderAt('#/nope');
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to explore' }).getAttribute('href')).toBe('#/');
    cleanup();
    await renderAt('#/model/0x1234');
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeTruthy();
  });

  it('reads through eth_call, plus block and chain numbers, and nothing else', async () => {
    fx.methods.clear();
    for (const hash of ['#/', `#/model/${IDS.repoA}`, `#/model/${IDS.repoA}/files`, `#/model/${IDS.repoA}/reputation`, '#/staking']) {
      await renderAt(hash);
      await waitFor(() => {
        expect(screen.queryByText('Opening hub…')).toBeNull();
        expect(screen.queryByText(/^Loading/)).toBeNull();
      });
      cleanup();
    }
    expect(fx.methods.has('eth_call')).toBe(true);
    const allowed = ['eth_call', 'eth_blockNumber', 'eth_chainId'];
    expect([...fx.methods].filter((method) => !allowed.includes(method))).toEqual([]);
  });

  it('uses relative hash links only, so the app works beneath an IPFS subpath', async () => {
    await renderAt('#/staking');
    // The skip link's click handler focuses <main> and never changes the hash (see test/revision.test.tsx).
    const hrefs = Array.from(document.querySelectorAll('a:not(.skip-link)')).map((a) => a.getAttribute('href'));
    expect(hrefs.length).toBeGreaterThan(0);
    for (const href of hrefs) expect(href?.startsWith('#/')).toBe(true);
  });
});
