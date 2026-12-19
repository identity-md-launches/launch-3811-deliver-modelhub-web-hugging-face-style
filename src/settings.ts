import { isAddress } from 'viem';
import { sepolia } from 'viem/chains';

export interface Settings {
  readonly chainId: 11155111;
  readonly chain: typeof sepolia;
  readonly rpcUrl: string;
  readonly ipfsGatewayUrl: string;
  readonly arweaveGatewayUrl: string;
  readonly modelRegistryAddress: `0x${string}`;
  readonly agentReputationAdapterAddress: `0x${string}`;
  readonly securityStakingAddress: `0x${string}`;
}

export interface SettingsOverrides {
  rpcUrl?: string;
  ipfsGatewayUrl?: string;
  arweaveGatewayUrl?: string;
  modelRegistryAddress?: string;
  agentReputationAdapterAddress?: string;
  securityStakingAddress?: string;
}

const defaults: Settings = {
  chainId: 11155111,
  chain: sepolia,
  rpcUrl: sepolia.rpcUrls.default.http[0],
  // ipfs.io and dweb.link answer CAR requests with a cross-host 301, which the verifier refuses.
  ipfsGatewayUrl: 'https://gateway.pinata.cloud/ipfs/',
  arweaveGatewayUrl: 'https://arweave.net/',
  modelRegistryAddress: '0x733e096be00cd6c20ef0ee06258f4bf48ff3324b',
  agentReputationAdapterAddress: '0xfd79f7f9e45f8cdafa5950c000f3a83a83fac026',
  securityStakingAddress: '0xbdff2623234cc113f38011cffd5b0eb2c42a5ad5',
};

function validatedHttpsUrl(value: string, name: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${name} must be an absolute HTTPS URL`);
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw new Error(`${name} must be an absolute HTTPS URL without credentials`);
  }
  return parsed.toString();
}

function validatedAddress(value: string, name: string): `0x${string}` {
  if (!isAddress(value)) throw new Error(`${name} must be a valid Ethereum address`);
  return value as `0x${string}`;
}

export function resolveSettings(overrides: SettingsOverrides = {}): Settings {
  return Object.freeze({
    ...defaults,
    rpcUrl: validatedHttpsUrl(overrides.rpcUrl ?? defaults.rpcUrl, 'RPC URL'),
    ipfsGatewayUrl: validatedHttpsUrl(overrides.ipfsGatewayUrl ?? defaults.ipfsGatewayUrl, 'IPFS gateway URL'),
    arweaveGatewayUrl: validatedHttpsUrl(overrides.arweaveGatewayUrl ?? defaults.arweaveGatewayUrl, 'Arweave gateway URL'),
    modelRegistryAddress: validatedAddress(overrides.modelRegistryAddress ?? defaults.modelRegistryAddress, 'ModelRegistry address'),
    agentReputationAdapterAddress: validatedAddress(overrides.agentReputationAdapterAddress ?? defaults.agentReputationAdapterAddress, 'AgentReputationAdapter address'),
    securityStakingAddress: validatedAddress(overrides.securityStakingAddress ?? defaults.securityStakingAddress, 'SecurityStaking address'),
  });
}

const env = import.meta.env;
export const settings = resolveSettings({
  rpcUrl: env.VITE_RPC_URL,
  ipfsGatewayUrl: env.VITE_IPFS_GATEWAY_URL,
  arweaveGatewayUrl: env.VITE_ARWEAVE_GATEWAY_URL,
  modelRegistryAddress: env.VITE_MODEL_REGISTRY_ADDRESS,
  agentReputationAdapterAddress: env.VITE_AGENT_REPUTATION_ADAPTER_ADDRESS,
  securityStakingAddress: env.VITE_SECURITY_STAKING_ADDRESS,
});

/** localStorage key for visitor overrides set on the Settings page. */
export const SETTINGS_STORAGE_KEY = 'modelhub.settings.v1';

const OVERRIDE_KEYS = [
  'rpcUrl', 'ipfsGatewayUrl', 'arweaveGatewayUrl',
  'modelRegistryAddress', 'agentReputationAdapterAddress', 'securityStakingAddress',
] as const satisfies readonly (keyof SettingsOverrides)[];

/** Page-URL query names (before the `#`) that override a setting for one visit. */
export const URL_OVERRIDE_PARAMS: Readonly<Record<string, keyof SettingsOverrides>> = {
  rpc: 'rpcUrl',
  ipfs: 'ipfsGatewayUrl',
  arweave: 'arweaveGatewayUrl',
  registry: 'modelRegistryAddress',
  reputation: 'agentReputationAdapterAddress',
  staking: 'securityStakingAddress',
};

function pickOverrides(value: unknown): SettingsOverrides {
  const out: SettingsOverrides = {};
  if (typeof value !== 'object' || value === null) return out;
  for (const key of OVERRIDE_KEYS) {
    const v = (value as Record<string, unknown>)[key];
    if (typeof v === 'string' && v.trim() !== '') out[key] = v.trim();
  }
  return out;
}

/** Overrides saved in this browser, or none when storage is empty, blocked or malformed. */
export function readStoredOverrides(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): SettingsOverrides {
  try {
    const raw = storage?.getItem(SETTINGS_STORAGE_KEY);
    return raw ? pickOverrides(JSON.parse(raw)) : {};
  } catch {
    return {};
  }
}

/** Save overrides after validating them; `null` clears them. Throws on an invalid value. */
export function writeStoredOverrides(overrides: SettingsOverrides | null,
  storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined = globalThis.localStorage): Settings {
  if (overrides === null) {
    storage?.removeItem(SETTINGS_STORAGE_KEY);
    return settings;
  }
  const picked = pickOverrides(overrides);
  const resolved = resolveSettings({ ...buildOverrides(), ...picked });
  storage?.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(picked));
  return resolved;
}

/** Overrides from `?rpc=&ipfs=&arweave=&registry=&reputation=&staking=` in the page URL. */
export function readUrlOverrides(search: string = globalThis.location?.search ?? ''): SettingsOverrides {
  const params = new URLSearchParams(search);
  const out: SettingsOverrides = {};
  for (const [name, key] of Object.entries(URL_OVERRIDE_PARAMS)) {
    const v = params.get(name);
    if (v && v.trim()) out[key] = v.trim();
  }
  return out;
}

function buildOverrides(): SettingsOverrides {
  return Object.fromEntries(Object.entries({
    rpcUrl: env.VITE_RPC_URL,
    ipfsGatewayUrl: env.VITE_IPFS_GATEWAY_URL,
    arweaveGatewayUrl: env.VITE_ARWEAVE_GATEWAY_URL,
    modelRegistryAddress: env.VITE_MODEL_REGISTRY_ADDRESS,
    agentReputationAdapterAddress: env.VITE_AGENT_REPUTATION_ADAPTER_ADDRESS,
    securityStakingAddress: env.VITE_SECURITY_STAKING_ADDRESS,
  }).filter(([, v]) => typeof v === 'string' && v !== '')) as SettingsOverrides;
}

/** Where the effective settings came from, and any override that was refused. */
export interface RuntimeSettings {
  readonly settings: Settings;
  readonly source: 'build' | 'browser' | 'url';
  readonly error?: string;
}

/**
 * Effective settings: build-time values, then saved browser overrides, then page-URL
 * overrides. An invalid override set is refused as a whole and reported.
 */
export function loadRuntimeSettings(search?: string, storage?: Pick<Storage, 'getItem'>): RuntimeSettings {
  const stored = readStoredOverrides(storage ?? globalThis.localStorage);
  const fromUrl = readUrlOverrides(search);
  const source = Object.keys(fromUrl).length ? 'url' : Object.keys(stored).length ? 'browser' : 'build';
  try {
    return { settings: resolveSettings({ ...buildOverrides(), ...stored, ...fromUrl }), source };
  } catch (e) {
    return { settings, source: 'build', error: (e as Error).message };
  }
}
