import { useCallback, useEffect, useState, type MouseEvent } from 'react';
import type { Transport } from 'viem';
import { createHub, HubProvider, type Hub } from './data';
import {
  loadRuntimeSettings, writeStoredOverrides, type RuntimeSettings, type Settings, type SettingsOverrides,
} from './settings';
import { openCache, type Cache } from './storage';
import { AsyncState, formatRoute, Notice, RegistryLabel, useRoute, type ModelTab, type Route } from './ui';
import ExplorerView from './views/explorer';
import ModelCardView, { CommitView } from './views/card';
import FilesView from './views/files';
import ReputationView from './views/reputation';
import StakingView from './views/staking';
import SettingsView from './views/settings';

/**
 * Application options. Production renders `<App />`, which opens IndexedDB and
 * reads Sepolia through viem's HTTP transport. The remaining fields are test
 * seams: an RPC transport, a gateway fetch, a pre-opened cache, and settings.
 */
export interface AppOptions {
  readonly transport?: Transport;
  readonly fetch?: typeof globalThis.fetch;
  readonly cache?: Cache;
  readonly settings?: Settings;
}

type HubState = { status: 'opening' } | { status: 'ready'; hub: Hub } | { status: 'failed' };

const MODEL_TABS: readonly { readonly tab: ModelTab; readonly label: string }[] = [
  { tab: 'card', label: 'Model card' },
  { tab: 'files', label: 'Files' },
  { tab: 'reputation', label: 'Reputation' },
];

/** Open the cache and build the hub once per option set. Closes a cache it opened. */
function useHubState({ transport, fetch, cache, settings: config }: AppOptions & { settings: Settings }): HubState {
  const [state, setState] = useState<HubState>({ status: 'opening' });

  useEffect(() => {
    let active = true;
    let owned: Cache | undefined;
    (async () => {
      try {
        const store = cache ?? await openCache();
        if (!active) {
          if (!cache) store.close();
          return;
        }
        owned = cache ? undefined : store;
        setState({ status: 'ready', hub: createHub({ settings: config, cache: store, transport, fetch }) });
      } catch {
        if (active) setState({ status: 'failed' });
      }
    })();
    return () => {
      active = false;
      owned?.close();
      owned = undefined;
    };
  }, [cache, config, transport, fetch]);

  return state;
}

type NetworkState = { status: 'checking' } | { status: 'ok' } | { status: 'error'; message: string; wrongChain: boolean };

function useNetwork(state: HubState): NetworkState {
  const [network, setNetwork] = useState<NetworkState>({ status: 'checking' });
  useEffect(() => {
    if (state.status !== 'ready') return;
    let active = true;
    setNetwork({ status: 'checking' });
    void state.hub.network().then(result => {
      if (!active) return;
      setNetwork(result.ok ? { status: 'ok' } : {
        status: 'error', message: result.error.message, wrongChain: result.error.code === 'WRONG_CHAIN',
      });
    });
    return () => { active = false; };
  }, [state]);
  return network;
}

function Header({ route, chainId, network }: { route: Route; chainId: number; network: NetworkState }) {
  const label = network.status === 'ok' ? 'Sepolia'
    : network.status === 'checking' ? 'Checking RPC'
      : network.wrongChain ? 'Wrong chain' : 'RPC offline';
  return (
    <header className="topbar">
      <a className="brand" href="#/" aria-label="ModelHub home">
        <span className="brand-mark" aria-hidden="true">M</span>
        <span>modelhub<span className="brand-period">.</span></span>
      </a>
      <nav aria-label="Main navigation">
        <a href="#/" aria-current={route.kind === 'explorer' ? 'page' : undefined}>Explore</a>
        <a href="#/staking" aria-current={route.kind === 'staking' ? 'page' : undefined}>Staking</a>
        <a href="#/settings" aria-current={route.kind === 'settings' ? 'page' : undefined}>Settings</a>
      </nav>
      <a className="network-pill" href="#/settings" data-status={network.status === 'error' ? 'error' : network.status}
        title={network.status === 'error' ? network.message : `Chain ${chainId}`}>
        <span className="status-dot" aria-hidden="true" /> {label}
        {network.status === 'ok' && <span className="chain-id">{chainId}</span>}
      </a>
    </header>
  );
}

function Hero() {
  return (
    <div className="hero">
      <h1 id="page-title">Open models, checked on-chain</h1>
      <p className="intro">A read-only model hub on Ethereum Sepolia: search the ownerless registry, then verify every file yourself.</p>
      <RegistryLabel className="hero-label" />
    </div>
  );
}

function ModelPage({ route }: { route: Extract<Route, { kind: 'model' }> }) {
  const { repoId, tab, commit } = route;
  return (
    <section className="model-page" aria-label="Model">
      <nav aria-label="Model sections" className="model-tabs">
        {MODEL_TABS.map(({ tab: id, label }) => (
          <a
            key={id}
            href={formatRoute({ kind: 'model', repoId, tab: id, commit })}
            aria-current={id === tab ? 'page' : undefined}
          >
            {label}
          </a>
        ))}
      </nav>
      {tab === 'card' && <ModelCardView repoId={repoId} commit={commit} />}
      {tab === 'files' && <FilesView repoId={repoId} commit={commit} />}
      {tab === 'reputation' && <ReputationView repoId={repoId} commit={commit} />}
    </section>
  );
}

function NotFound({ hash }: { hash: string }) {
  return (
    <section className="not-found" aria-labelledby="not-found-title">
      <h1 id="not-found-title">Page not found</h1>
      <p className="intro">No view matches <code>{hash || '#/'}</code>.</p>
      <a href="#/">Back to explore</a>
    </section>
  );
}

function Page({ route, runtime, onSave }: { route: Route; runtime: RuntimeSettings; onSave: (o: SettingsOverrides | null) => Settings }) {
  switch (route.kind) {
    case 'explorer':
      return (
        <section className="explorer-page" aria-labelledby="page-title">
          <Hero />
          <ExplorerView query={route.query} />
        </section>
      );
    case 'model':
      return <ModelPage route={route} />;
    case 'commit':
      return <CommitView commitHash={route.commitHash} />;
    case 'staking':
      return <StakingView />;
    case 'settings':
      return <SettingsView current={runtime.settings} source={runtime.source}
        loadError={runtime.error} onSave={onSave} />;
    case 'notFound':
      return <NotFound hash={route.hash} />;
  }
}

function skipToContent(event: MouseEvent<HTMLAnchorElement>) {
  // The hash is the route; move focus without changing it.
  event.preventDefault();
  const main = document.getElementById('main');
  main?.focus();
  main?.scrollIntoView?.();
}

export default function App(options: AppOptions = {}) {
  const route = useRoute();
  const [runtime, setRuntime] = useState<RuntimeSettings>(() =>
    options.settings ? { settings: options.settings, source: 'build' } : loadRuntimeSettings());
  const state = useHubState({ ...options, settings: runtime.settings });
  const network = useNetwork(state);
  const onSave = useCallback((overrides: SettingsOverrides | null) => {
    const saved = writeStoredOverrides(overrides);
    const next: RuntimeSettings = overrides === null ? loadRuntimeSettings('') : { settings: saved, source: 'browser' };
    setRuntime(next);
    return next.settings;
  }, []);

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main" onClick={skipToContent}>Skip to content</a>
      <Header route={route} chainId={runtime.settings.chainId} network={network} />
      <main id="main" tabIndex={-1}>
        {network.status === 'error' && network.wrongChain && route.kind !== 'settings' && (
          <Notice tone="warning" title="Wrong network">
            <p>{network.message}</p>
          </Notice>
        )}
        {state.status === 'opening' && <AsyncState status="loading" message="Opening hub…" />}
        {state.status === 'failed' && (
          <Notice tone="warning" title="Hub unavailable">
            This browser could not open the local cache. Reload the page to try again.
          </Notice>
        )}
        {state.status === 'ready' && (
          <HubProvider hub={state.hub}>
            <Page route={route} runtime={runtime} onSave={onSave} />
          </HubProvider>
        )}
      </main>
      <footer><span>modelhub</span><span>Read-only · Ethereum Sepolia · no wallet</span></footer>
    </div>
  );
}
