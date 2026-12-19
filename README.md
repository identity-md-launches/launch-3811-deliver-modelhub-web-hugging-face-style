# modelhub-web

A read-only, non-KYC model hub for the ModelHub registry on Ethereum Sepolia (chain 11155111), in the
style of a Hugging Face model browser. It is a static site: relative asset URLs, hash routes, no
backend, no wallet and no transactions. Every value comes from `eth_call` view calls and from content
checked against its IPFS CID or Arweave ID in the browser.

The production export is committed in `dist/`. Pin that folder as-is; nothing needs rebuilding to publish.

## Important: how this differs from the requested base

The brief asked to build on `identity-md-launches/goal-3809-build-modelhub-web-static-ipfs-deployabl`
at `443cab6` and to keep its Vite + React + TypeScript app with viem. **That repository could not be
fetched in this run**: the build machine's network proxy refused every connection from the shell
(github.com, codeload.github.com and registry.npmjs.org all failed with "Proxy CONNECT aborted"), so
neither the base source nor any npm package (Vite, React, viem, TypeScript) could be installed.

So this tree is a **new implementation of the same feature set with no npm dependencies**:

- TypeScript source in `src/` using only erasable syntax, compiled by Node's built-in type stripper
  (`scripts/build.mjs`) into plain ES modules under `dist/assets/`.
- A small vanilla DOM layer (`src/ui/dom.ts`) instead of React.
- A built-in ABI codec, Keccak-256 and SHA-256 (`src/lib/abi.ts`, `keccak.ts`, `sha256.ts`) instead of viem.
- The IndexedDB cache for immutable data is kept (`src/lib/cache.ts`).

The contract ABIs (`abi/*.json`) are the view-function subset of
`identity-md-launches/launch-3792-deploy-goal-s-three-contracts` `abi/*.json` at `26d45bc`, transcribed
from the files as published on GitHub (read through a web fetch tool, since cloning was blocked). Every
function name, argument and tuple component order used here is from those files; the selectors are
computed from the canonical signatures at runtime. If the base app is reintroduced later, these
modules can sit beside it or be swapped for viem.

## Requirements

- Node.js 22.18 or newer (uses `module.stripTypeScriptTypes` and `node --test` on `.ts` files).
- npm 10+. There are no dependencies; `package-lock.json` is committed and empty of packages.

## Install, preview, rebuild

```sh
npm install          # no packages to fetch; creates nothing but confirms the lockfile
npm run typecheck    # syntax + import/export check of every .ts file (see limits below)
npm test             # 27 tests: ABI, CID/Arweave, manifest, mocked RPC, views, dist/subpath
npm run build        # writes dist/
npm run release      # build + refresh release/manifest.json with file sizes and sha256
npm run preview      # serves dist/ at http://localhost:4173/ and under /ipfs/bafy-test/
```

`npm run typecheck:tsc` runs `tsc --noEmit` against `tsconfig.json` where TypeScript is installed. It
could not run here (no TypeScript package available offline).

## Settings and overrides

Defaults (in `src/lib/settings.ts`):

| Setting | Default |
| --- | --- |
| RPC | `https://ethereum-sepolia-rpc.publicnode.com` |
| IPFS gateway | `https://ipfs.io` (asked for raw blocks with `?format=raw`) |
| Arweave gateway | `https://arweave.net` |
| ModelRegistry | `0x733e096be00cd6c20ef0ee06258f4bf48ff3324b` |
| AgentReputationAdapter | `0xfd79f7f9e45f8cdafa5950c000f3a83a83fac026` |
| SecurityStaking | `0xbdff2623234cc113f38011cffd5b0eb2c42a5ad5` |

Override any of them on the Settings page (saved in `localStorage`) or in the URL before the hash:
`?rpc=…&ipfs=…&arweave=…&registry=…&reputation=…&staking=…`. Invalid values fall back to the default
for that field only.

## Routes

| Hash route | View |
| --- | --- |
| `#/` | Explorer: `repoCount` + `repoIdsPage`, `getRepo`, `slugOf`, head manifest via `getCommit(headOf(id)).manifestCID`; search by slug (`repoIdOf`), repoId or commitHash; filters for relation (BASE, FINETUNE, QUANTIZED, ADAPTER, MERGE), format, quantization and VRAM fit |
| `#/repo/<repoId>` | Model card: verified README, owner, maintainer, pending owner, roleEpoch, `commitHashesPage` history with parentHash, baseRepoId and `derivativesPage` lineage, mergeParents marked as unverified claims |
| `#/repo/<repoId>/files?commit=` | Files: per-build tabs, sizes, SHA256 copy, BitTorrent magnets, sources, `modelhub-cli manifest verify <CID>`, in-browser streaming SHA-256 for shards under 2 GB |
| `#/repo/<repoId>/reputation?commit=` | Attestations and benchmarks per commit, grouped by registry address, after checking `repoOfCommit(commit) == repoId` |
| `#/commit/<hash>`, `#/lookup` | Direct commitHash / repoId lookup |
| `#/staking` | SecurityStaking owner, treasury, disputeResolver, disputeThreshold, supported tokens and the permanent notice "Frozen (v1 held): REL-01, same-commit voting, SS-02, SS-06" |
| `#/settings` | RPC, gateway and contract overrides |

Every slug is shown with "registry: ownerless" and the repo owner's address. First-come slugs prove
nothing, a parent never endorses a derivative, and reputation records are claims, not audits.

## Content verification

- Manifest and README references must be an immutable IPFS CID (CIDv0 or CIDv1, sha2-256, raw or
  dag-pb) or an Arweave transaction ID. HTTP URLs, IPNS names and CID paths are rejected.
- IPFS content is fetched block by block as raw blocks; each block's digest is checked against its CID
  before use, and dag-pb UnixFS files are reassembled from verified leaves.
- Arweave content is accepted only after checking ID = SHA-256(signature), the RSA-PSS signature over
  the format-2 deep hash, `data_size`, and the data against `data_root` (Arweave chunk Merkle tree).
- Anything over 1 MiB is rejected, as is any manifest whose `schema` is not `modelhub.manifest/1`.
- The README must also match `readme.sha256` from the verified manifest.
- File sources of types `bittorrent-v1`, `bittorrent-v2`, `ipfs`, `arweave`, `filecoin`, `sia`,
  `swarm`, `walrus` and `https` are listed by type; any other type is labeled "unverified mirror" and
  never linked.

## Source layout

```
abi/                 transcribed view-function ABIs (launch-3792 @ 26d45bc)
src/abi/             the same ABIs as TS modules
src/lib/             abi, keccak, sha256, bytes, cid (IPFS + Arweave), manifest, rpc, cache, settings, hub
src/ui/              dom helpers, safe markdown renderer
src/views/           explorer, repo (card/files/reputation), other (staking/lookup/settings)
src/main.ts          shell + hash router dispatch;  src/router.ts  hash parsing
src/styles.css       design tokens and all styles (see DESIGN.md)
index.html, public/  entry page, favicon.svg, og.png
scripts/             build, check, preview, og image generator
test/                node:test suites + fixtures (mocked RPC and gateway)
dist/                committed production export
release/manifest.json  release file list with sizes and sha256
docs/IPFS_DEPLOY.md  pinning dist/ and setting an ENS contenthash
docs/VALIDATION.md   what was checked, results, design review and limitations
```

## Validation summary (this build)

Recorded in full in `docs/VALIDATION.md`.

- `npm run build`: passed, 20 modules, 24 files in `dist/`.
- `npm run typecheck` (syntax + imports): passed, 25 files. A full `tsc --noEmit` did **not** run (TypeScript unavailable offline).
- `npm test`: 27 passed, 0 failed.
- Design probe (`taste.mjs`): **did not run**: Playwright is not installed and could not be installed offline.
- No browser was available: rendered layout at 320/390/1440 px, contrast ratios and screenshots were **not** observed.
