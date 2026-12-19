// Network settings. Defaults target Ethereum Sepolia; every value can be overridden in the
// Settings view (stored in localStorage) or with a ?rpc=&ipfs=&arweave=&registry=&reputation=&staking= query.
export const CHAIN_ID = 11155111;
                                                                                                                                                
export const DEFAULTS           = {
  rpcUrl: 'https://ethereum-sepolia-rpc.publicnode.com',
  ipfsGateway: 'https://ipfs.io',
  arweaveGateway: 'https://arweave.net',
  registry: '0x733e096be00cd6c20ef0ee06258f4bf48ff3324b',
  reputation: '0xfd79f7f9e45f8cdafa5950c000f3a83a83fac026',
  staking: '0xbdff2623234cc113f38011cffd5b0eb2c42a5ad5',
};
const KEY = 'modelhub.settings.v1';
const QUERY_KEYS                                 = { rpc: 'rpcUrl', ipfs: 'ipfsGateway', arweave: 'arweaveGateway', registry: 'registry', reputation: 'reputation', staking: 'staking' };
export const isAddress = (s        )          => /^0x[0-9a-fA-F]{40}$/.test(s);
export const isHttpUrl = (s        )          => /^https?:\/\/[^\s]+$/i.test(s);

export function validateSettings(s          )           {
  const errs           = [];
  if (!isHttpUrl(s.rpcUrl)) errs.push('RPC URL must start with http:// or https://');
  if (!isHttpUrl(s.ipfsGateway)) errs.push('IPFS gateway must start with http:// or https://');
  if (!isHttpUrl(s.arweaveGateway)) errs.push('Arweave gateway must start with http:// or https://');
  for (const k of ['registry', 'reputation', 'staking']         ) if (!isAddress(s[k])) errs.push(`${k} must be a 0x address (40 hex characters)`);
  return errs;
}
export function loadSettings(search = typeof location !== 'undefined' ? location.search : '')           {
  let stored                    = {};
  try { stored = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? '{}')                     ; } catch { stored = {}; }
  const merged           = { ...DEFAULTS, ...stored };
  const q = new URLSearchParams(search);
  for (const [qk, sk] of Object.entries(QUERY_KEYS)) { const v = q.get(qk); if (v) merged[sk] = v; }
  for (const k of Object.keys(DEFAULTS)                      ) {
    const probe = { ...DEFAULTS, [k]: merged[k] };
    if (typeof merged[k] !== 'string' || validateSettings(probe).length) merged[k] = DEFAULTS[k];
  }
  return merged;
}
export function saveSettings(s          )       {
  globalThis.localStorage?.setItem(KEY, JSON.stringify(s));
}
export function resetSettings()       {
  globalThis.localStorage?.removeItem(KEY);
}
export const trimSlash = (u        )         => u.replace(/\/+$/, '');


//# sourceURL=lib/settings.ts