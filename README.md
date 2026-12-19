# ModelHub Web

A static, read-only React application for the ModelHub registry on Ethereum Sepolia. Vite emits relative asset URLs and every route is a hash route, so `dist/` can be served from an IPFS gateway or a subpath. The app makes view calls (`eth_call`) and gateway retrievals only: no logs, wallet, write or backend requests.

## Requirements and commands

Use Node.js 20.19+ or 22.12+ and npm 10+.

- `npm run dev` starts the local Vite server.
- `npm run typecheck` runs strict TypeScript checking.
- `npm test` runs Vitest once. Tests under `src/` and `test/` matching `*.test.ts` or `*.test.tsx` are discovered.
- `npm run build` typechecks and builds the production site into `dist/`.
- `npm run preview` serves the built site locally.
- `node scripts/restore.mjs` validates the lockfile's versioned HTTPS resolutions and integrity metadata, then performs a clean npm install. Use `node scripts/restore.mjs --offline` when the exact locked packages are already available in npm's local cache.

The lockfile pins every package version and npm verifies downloaded package integrity during installation. Restore works online from the registry, or offline when npm's cache already contains every locked package. Dependencies and caches are not checked in; do not commit `node_modules/`. The production export in `dist/` is committed (see Release).

### Install, preview and rebuild

```sh
npm ci             # install the locked dependencies
npm run build      # typecheck, then rebuild dist/
npm run preview    # serve dist/ locally
node scripts/release-manifest.mjs && node release/verify.mjs   # refresh and check release/manifest.json
```

## Build-time settings

All overrides are public values embedded at build time. Set any of these `VITE_` variables before running the build:

| Variable | Default |
| --- | --- |
| `VITE_RPC_URL` | Sepolia public RPC URL from viem's chain definition |
| `VITE_IPFS_GATEWAY_URL` | `https://gateway.pinata.cloud/ipfs/` |
| `VITE_ARWEAVE_GATEWAY_URL` | `https://arweave.net/` |
| `VITE_MODEL_REGISTRY_ADDRESS` | `0x733e096be00cd6c20ef0ee06258f4bf48ff3324b` |
| `VITE_AGENT_REPUTATION_ADAPTER_ADDRESS` | `0xfd79f7f9e45f8cdafa5950c000f3a83a83fac026` |
| `VITE_SECURITY_STAKING_ADDRESS` | `0xbdff2623234cc113f38011cffd5b0eb2c42a5ad5` |

URLs must be absolute HTTPS URLs without embedded credentials, and contract values must be valid Ethereum addresses. The settings module exports `Settings`, `SettingsOverrides`, `resolveSettings(overrides)`, and the validated singleton `settings`. `settings.chain` is viem's public Sepolia chain definition and `settings.chainId` is `11155111`.

## Entry points and dependencies

`src/main.tsx` mounts `src/App.tsx`; global responsive styles live in `src/base.css`. `vite.config.ts` sets `base: './'` and configures React and Vitest. Runtime packages are pinned by `package-lock.json`, including React, viem, IDB, Zod, IPLD/IPFS, Arweave, Noble hashes, and Markdown rendering support.

## Routes

Every link is a relative hash link (`#/...`), so the app works beneath an IPFS subpath. Unknown paths and malformed ids render the not-found page.

| Hash | View |
| --- | --- |
| `#/` (or empty) | Explorer. Query keys: `q` (exact slug), `relation` (`BASE`, `FINETUNE`, `QUANTIZED`, `ADAPTER`, `MERGE`), `format`, `quant`, `vram` (decimal minVramGb). |
| `#/model/<repoId>` | Model card: README, owner and roles, commit history, lineage. |
| `#/model/<repoId>/files` | Per-build files, sizes, sha256, magnet links, sources, CLI verify command. |
| `#/model/<repoId>/reputation` | Attestations and benchmarks grouped by identity registry. |
| `#/model/<repoId>?commit=<hash>` | Any model tab with a selected commit (`/files` and `/reputation` accept it too). |
| `#/commit/<commitHash>` | Resolves the commit to its repository and shows its card. |
| `#/staking` | Read-only security staking snapshot with the frozen-features banner. |

`src/App.tsx` exports `App(options?)`, where `AppOptions` is `{ transport?, fetch?, cache?, settings? }`. The first three are test seams; production renders `<App />`.

## Modules

- `src/App.tsx`: opens the IndexedDB cache, builds the hub with `createHub`, wraps the routes in `HubProvider`, and routes with `useRoute`.
- `src/settings.ts`: `resolveSettings`, `settings`. `src/storage` and `src/cache.ts`: `openCache` and the IndexedDB cache.
- `src/data`: the hub (`createHub`, `Hub`, `HubResult`), `HubProvider`, `useHub`, `useLoad`.
- `src/chain/registry`, `src/chain/reputation`, `src/chain/staking`: view-only contract readers and their ABIs.
- `src/content`, `src/ipfs`, `src/arweave`: verified manifest retrieval. Each checks the CID or data root before any bytes are used.
- `src/manifest`: `modelhub.manifest/1` types, validator (1 MiB limit) and immutable-ID parsing.
- `src/files`: builds, magnet links, source descriptions, browser hashing under 2 GB, CLI command text.
- `src/ui`: presentation kit (`Identity`, `Feedback`, `Tabs`, `Markdown`, `CopyButton`) and the hash router (`parseHash`, `formatRoute`, `navigate`, `useRoute`).
- `src/views/explorer`, `src/views/card`, `src/views/files`, `src/views/reputation`, `src/views/staking`: the five views.
- `docs/IPFS_DEPLOY.md`: how to pin `dist/` and set the ENS contenthash.

## Tests

- `npm test` runs every `*.test.ts(x)` under `src/` and `test/`.
- `test/e2e/app.e2e.test.tsx` renders `App` over a mocked RPC transport (calldata decoded from the real ABIs, results ABI-encoded) and a mocked gateway that serves real CAR files. It walks the five views, deep links, and the RPC and gateway failure states, and checks that only view reads reach the RPC. Fixtures are in `test/e2e/fixtures.ts`.
- `test/bootstrap.test.tsx` covers settings and hash navigation through the app shell.
- `test/patience.ts` gives UI tests a longer wait budget, so a loaded machine does not fail them. Import it in any test that uses `findBy*` or `waitFor`.
- No test contacts the network.
- Default IPFS gateway: `https://gateway.pinata.cloud/ipfs/`. `ipfs.io` and `dweb.link` answer `?format=car` requests for the current Sepolia head manifests with a cross-host HTTP 301, which the verifier refuses, so they are not the default.

## Release

This checkout includes the production site in dist/. Run node release/verify.mjs to verify the shipped files, then follow docs/IPFS_DEPLOY.md to pin dist/.

`npm run build` rebuilds `dist/`; after a rebuild, run `node scripts/release-manifest.mjs` to record the new files in `release/manifest.json`, then `node release/verify.mjs`. Validation commands and their results are recorded in `docs/VALIDATION.md`.
