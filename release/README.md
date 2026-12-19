# Release: modelhub-web production build

`dist/` is the production build of modelhub-web, committed exactly as `npm run build` wrote it.
`release/manifest.json` records the trunk commit it was built from
(`3b1180411a00697dea584c18a32634065875937a`), the build command, the Node version used, and for
every file in `dist/` its path, size in bytes and sha256.

## Check the shipped build

```sh
node release/verify.mjs
```

This uses Node built-ins only and needs no install. It exits 0 only when `dist/` holds exactly the
files in the manifest, no more and no fewer, with the recorded sizes and sha256 digests, and when every `src`/`href` in
`dist/index.html` is a relative URL that points to a file inside `dist/`. Otherwise it prints each
mismatch (missing, unexpected, size, sha256, non-relative URL, dangling reference) and exits 1.

## Rebuild and compare

```sh
git checkout 3b1180411a00697dea584c18a32634065875937a
node scripts/restore.mjs      # validates the lockfile and runs a clean npm install
rm -rf dist
npm run build                 # tsc --noEmit && vite build
git checkout <release commit> -- release/   # bring back the manifest and verifier if needed
node release/verify.mjs
```

If you check out the release commit itself, `npm run build` overwrites `dist/` in place. After that,
`node release/verify.mjs` (or `git status dist/`) shows whether the rebuild matches byte for byte.
Two consecutive builds on the build machine (Node v24.21.0, npm 11.19.0, Linux) produced identical bytes.
The build uses only the default settings: no `VITE_*` overrides were set. If you set any override, the
bundle changes and the hashes will not match. To publish, see `docs/IPFS_DEPLOY.md`.

## Built files

| Path | Bytes |
| --- | --- |
| dist/index.html | 578 |
| dist/assets/index-CTogxNkp.js | 884080 |
| dist/assets/index-B2x1hrVs.css | 15310 |
| dist/assets/ccip-Dprpz7z5.js | 4464 |

## Tests on the build commit

`npm test` (`vitest run`, Vitest 4.1.12) on `3b11804`: 24 test files passed out of 24, and 637 tests
passed out of 637. `npm run build`, including `npm run typecheck`, exited 0.

| Test file | Tests |
| --- | --- |
| src/arweave/index.test.ts | 33 |
| src/chain/registry/index.test.ts | 35 |
| src/chain/reputation/index.test.ts | 5 |
| src/chain/staking/abi.test.ts | 15 |
| src/chain/staking/reader.test.ts | 9 |
| src/content/index.test.ts | 27 |
| src/data/hooks.test.tsx | 2 |
| src/data/index.test.ts | 11 |
| src/files/files.test.ts | 31 |
| src/ipfs/index.test.ts | 47 |
| src/manifest/manifest.test.ts | 127 |
| src/storage/index.test.ts | 13 |
| src/ui/Feedback.test.tsx | 13 |
| src/ui/Identity.test.tsx | 32 |
| src/ui/Markdown.test.tsx | 53 |
| src/ui/Tabs.test.tsx | 19 |
| src/ui/router.test.tsx | 98 |
| src/views/card/index.test.tsx | 14 |
| src/views/explorer/explorer.test.tsx | 9 |
| src/views/files/index.test.tsx | 7 |
| src/views/reputation/reputation.test.tsx | 8 |
| src/views/staking/index.test.tsx | 4 |
| test/bootstrap.test.tsx | 3 |
| test/e2e/app.e2e.test.tsx | 22 |

Vite warns that `index-*.js` is larger than 500 kB after minification (269 kB gzipped). This is only a
warning and the build still succeeds.
