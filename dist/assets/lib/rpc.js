// Read-only JSON-RPC client. Only eth_call and eth_chainId are ever sent (no log queries, no writes).
                                            
import { decodeResult, encodeCall } from './abi.js';

                                                                                                                                                                                     
export class RpcClient {
          id = 0;
           url        ;
          fetcher           ;
  constructor(url        , fetcher            ) {
    this.url = url;
    this.fetcher = fetcher ?? ((u, i) => fetch(u, i));
  }
  async request(method                            , params           )                  {
    const res = await this.fetcher(this.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++this.id, method, params }) });
    if (!res.ok) throw new Error(`RPC HTTP ${res.status}`);
    const body = (await res.json())                                                     ;
    if (body.error) throw new Error(`RPC error: ${body.error.message ?? 'unknown'}`);
    if (typeof body.result !== 'string') throw new Error('RPC returned no result');
    return body.result;
  }
  async call             (to        , abi               , name        , args            = [])             {
    const fn = abi.find((f) => f.name === name && f.inputs.length === args.length);
    if (!fn) throw new Error(`ABI has no ${name}/${args.length}`);
    const data = encodeCall(fn, args);
    const out = await this.request('eth_call', [{ to, data }, 'latest']);
    if (out === '0x') throw new Error(`${name} reverted or contract missing at ${to}`);
    return decodeResult(fn, out)     ;
  }
  async chainId()                  {
    return Number(BigInt(await this.request('eth_chainId', [])));
  }
}


//# sourceURL=lib/rpc.ts