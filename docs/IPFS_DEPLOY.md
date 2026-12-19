# Deploy ModelHub Web to IPFS and ENS

Publish the **directory containing `index.html` and `assets/`**. Keep the previous directory pinned until the new release works through ENS. In the steps below, replace `<CID>` with the directory CID from your pin and `<name.eth>` with the full ENS name you control.

## 1. Build and verify

From the repository root, use Node.js 20.19+ or 22.12+ and npm 10+. Restore the locked dependencies first.

```sh
node scripts/restore.mjs
```

Export any overrides in the build shell before running Vite. Leave a variable unset to use its default. All six values are **public and fixed at build time**. Never put secrets or private API keys in them. Changing the environment after pinning has no effect.

| Variable in [src/settings.ts](../src/settings.ts) | Default |
| --- | --- |
| `VITE_RPC_URL` | viem Sepolia `sepolia.rpcUrls.default.http[0]` |
| `VITE_IPFS_GATEWAY_URL` | `https://gateway.pinata.cloud/ipfs/` |
| `VITE_ARWEAVE_GATEWAY_URL` | `https://arweave.net/` |
| `VITE_MODEL_REGISTRY_ADDRESS` | `0x733e096be00cd6c20ef0ee06258f4bf48ff3324b` |
| `VITE_AGENT_REPUTATION_ADAPTER_ADDRESS` | `0xfd79f7f9e45f8cdafa5950c000f3a83a83fac026` |
| `VITE_SECURITY_STAKING_ADDRESS` | `0xbdff2623234cc113f38011cffd5b0eb2c42a5ad5` |

Use absolute HTTPS URLs without embedded credentials and valid Ethereum contract addresses. Check that the RPC and deployments are on Ethereum Sepolia (chain ID `11155111`). The app uses read-only contract calls and needs no wallet or backend.

The RPC and data gateways must allow cross-origin reads (CORS) from each site origin, including the ENS gateway. Allow RPC POST requests and browser preflights. IPFS gateways used for verified model retrieval must serve CAR responses. The [IPFS reader](../src/ipfs/index.ts) requests `?format=car` and expects HTTP 200 with `Content-Type: application/vnd.ipld.car` without redirects. A gateway that serves the site HTML may still fail this check.

```sh
npm run build
node release/verify.mjs
```

The build typechecks and emits `dist/`. Stop before pinning if either command fails. If the verifier is missing, use a checkout with the release step landed. Check the exact output you intend to pin and leave it unchanged.

## 2. Test beneath a subpath

From the repository root, serve the build locally under `/dist/` with a static server bound to loopback. For example, with Python 3 run

```sh
python3 -m http.server 8080 --bind 127.0.0.1
```

Open `http://127.0.0.1:8080/dist/#/`, navigate to `#/staking`, then reload. Confirm the staking view survives reload and the browser loads JS and CSS under `/dist/assets/`. Stop the server with Ctrl+C.

Vite uses `base: './'` for relative asset paths. Keep the trailing slash before the hash. The browser handles hash routing locally, so the server only needs to serve the directory index and files. No route rewrites are required.

## 3. Pin the directory as CIDv1

With an initialized, online [Kubo node](https://docs.ipfs.tech/reference/kubo/cli/#ipfs-add), run

```sh
ipfs add -r --cid-version 1 dist/
```

Take the CID from the final `dist` directory line. Save it with the release revision. Check the recursive pin and root entries after substituting that CID.

```sh
ipfs pin ls --type=recursive '<CID>'
ipfs ls '<CID>'
```

Expect `index.html` and `assets` directly at the root. A lone `dist` entry means an extra wrapper was added. Keep the node online while a pinning service fetches the root CID recursively. Wait for the service to report **pinned** for that CID.

Alternatively, upload `dist/` as a directory to a pinning service with CIDv1 selected. Preserve the hierarchy, check the same root entries and use the service's confirmed directory CID. Keep a persistent pin even after gateways start serving the site.

## 4. Check two independent gateways

Use the same directory CID on both gateways. For example, open

- `https://ipfs.io/ipfs/<CID>/#/`
- `https://dweb.link/ipfs/<CID>/#/`

On each, follow any site redirect, open `#/staking` and hard-refresh. Check that the page shows Sepolia and that scripts and styles return the expected files. Compare asset filenames with the verified `dist/index.html`. If assets fail, check the root layout and trailing slash before changing ENS.

In a fresh browser session, open a model with a known IPFS manifest. Inspect the Network panel for successful Sepolia reads and the CAR response. Check Arweave reads with an Arweave-backed record when available. Resolve CORS errors or unsupported gateway responses before publishing.

## 5. Point ENS at the verified root

Use an account authorized to manage the name on Ethereum mainnet. This record update happens outside the read-only Sepolia app. Save the current contenthash for rollback.

1. Open the name in the [ENS app](https://app.ens.domains/), edit its website/contenthash record, set it to `ipfs://<CID>` and confirm the update. Omit gateway URLs, paths and route hashes.
2. Alternatively, call `setContenthash(node, bytes)` on the name's current resolver. Use the namehash of the normalized name for `node` and [ENSIP-7](https://docs.ens.domains/ensip/7/) encoded IPFS contenthash bytes for the value. Raw URI text is invalid here.
3. After confirmation, reload the ENS records or read `contenthash(node)` from the resolver and decode it. Verify the protocol is IPFS and the CID matches the pinned directory.
4. Open `https://<name.eth>.limo/#/` and reload `#/staking`. Repeat the asset and data checks. If the resolver is correct but the site is stale, compare with the direct CID URLs and allow gateway caches to expire.

## Update or roll back

For each change, rebuild, verify, pin the new directory and test its new CID on both gateways. Update the same ENS contenthash, read it back and repeat the ENS gateway checks. To roll back, restore the previous pinned URI and verify it the same way. Retain the old pin through cache expiry and your rollback window.
