// Read-only JSON-RPC client. Only eth_call and eth_chainId are ever sent (no log queries, no writes).
import type { AbiFunction } from './abi.ts';
import { decodeResult, encodeCall } from './abi.ts';

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
export class RpcClient {
  private id = 0;
  readonly url: string;
  private fetcher: FetchLike;
  constructor(url: string, fetcher?: FetchLike) {
    this.url = url;
    this.fetcher = fetcher ?? ((u, i) => fetch(u, i));
  }
  async request(method: 'eth_call' | 'eth_chainId', params: unknown[]): Promise<string> {
    const res = await this.fetcher(this.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++this.id, method, params }) });
    if (!res.ok) throw new Error(`RPC HTTP ${res.status}`);
    const body = (await res.json()) as { result?: string; error?: { message?: string } };
    if (body.error) throw new Error(`RPC error: ${body.error.message ?? 'unknown'}`);
    if (typeof body.result !== 'string') throw new Error('RPC returned no result');
    return body.result;
  }
  async call<T = unknown>(to: string, abi: AbiFunction[], name: string, args: unknown[] = []): Promise<T> {
    const fn = abi.find((f) => f.name === name && f.inputs.length === args.length);
    if (!fn) throw new Error(`ABI has no ${name}/${args.length}`);
    const data = encodeCall(fn, args);
    const out = await this.request('eth_call', [{ to, data }, 'latest']);
    if (out === '0x') throw new Error(`${name} reverted or contract missing at ${to}`);
    return decodeResult(fn, out) as T;
  }
  async chainId(): Promise<number> {
    return Number(BigInt(await this.request('eth_chainId', [])));
  }
}
