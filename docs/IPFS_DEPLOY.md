# Deploying modelhub-web to IPFS and ENS

`dist/` is a complete static export: every URL in `index.html` is relative (`./assets/main.js`,
`./styles.css`, `./favicon.svg`, `./og.png`) and every route is a hash route (`#/repo/…`), so the
folder works at a gateway subpath (`https://<gateway>/ipfs/<cid>/`), at a subdomain gateway
(`https://<cid>.ipfs.<gateway>/`) and behind an ENS name. No server rewrites are needed.

## 1. Build (optional: `dist/` is committed)

```sh
npm test
npm run release      # rebuilds dist/ and refreshes release/manifest.json (sizes + sha256)
```

Check that `release/manifest.json` lists the files you are about to pin.

## 2. Pin `dist/`

Pin the directory itself, wrapped as a UnixFS directory, with CIDv1:

```sh
# Kubo (local node)
ipfs add -r --cid-version=1 --pin=true dist/
# the last line is the directory CID, e.g. "added bafybei… dist"

# or produce a CAR and upload it to any pinning service that accepts CARs
ipfs dag export <dir-cid> > modelhub-web.car
```

With a remote pinning service configured in Kubo:

```sh
ipfs pin remote add --service=<your-service> --name=modelhub-web <dir-cid>
```

Verify from a public gateway:

```text
https://<gateway>/ipfs/<dir-cid>/            -> the explorer loads
https://<gateway>/ipfs/<dir-cid>/#/staking   -> the staking view loads
```

Pin on at least two independent providers. The CID changes on every rebuild; pin the new one before
moving the ENS record.

## 3. Point an ENS name at it

1. Open the name in the ENS manager app (or your resolver's UI) on Ethereum mainnet.
2. Make sure the name uses a resolver that supports `contenthash` (the ENS Public Resolver does).
3. Set **Content hash** to `ipfs://<dir-cid>`. The app encodes it as EIP-1577 bytes
   (`0xe3010170…` for a CIDv1 dag-pb directory).
4. Confirm the transaction with the name's manager wallet.
5. Check: `https://<name>.eth.limo/` should serve the same `index.html`.

From a script, the same record can be set with `setContenthash(node, bytes)` on the resolver, where
`bytes` = `0xe3` + `01` + CID bytes (varint codec prefix `e301` for IPFS namespace).

## 4. Runtime settings after deploy

Visitors can override the RPC, gateways and contract addresses on `#/settings`, or by link:

```text
https://<name>.eth.limo/?rpc=https://my-sepolia-rpc.example&ipfs=https://my-gateway.example#/
```

The query part is read once on load; the hash route still decides the page.

## Notes

- The site sends only `eth_call` / `eth_chainId` to the RPC and raw-block (`?format=raw`) or Arweave
  `/tx/<id>` + `/<id>` requests to gateways. It works with any CORS-enabled Sepolia RPC and any
  trustless IPFS gateway.
- `og:image` is `./og.png`. Some link unfurlers require an absolute URL; if previews matter on a fixed
  domain, set `og:image` to the absolute URL before pinning.
