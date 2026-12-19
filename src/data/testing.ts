import { settings } from '../settings';
import type { Hub, HubResult } from './index';

/** No transport or storage. Unconfigured methods resolve to a typed error. */
export function createFakeHub(overrides: Partial<Hub> = {}): Hub {
  const missing = async (): Promise<HubResult<never>> => ({
    ok: false, error: { code: 'NOT_FOUND', message: 'No fixture configured' },
  });
  return {
    repos: missing, repo: missing, bySlug: missing, byCommit: missing,
    history: missing, lineage: missing, manifest: missing, reputation: missing,
    staking: missing,
    network: async () => ({ ok: true, data: { chainId: 11155111 } }),
    gateways: { ipfsGatewayUrl: settings.ipfsGatewayUrl, arweaveGatewayUrl: settings.arweaveGatewayUrl },
    ...overrides,
  };
}
