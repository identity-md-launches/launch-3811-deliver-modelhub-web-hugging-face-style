# Validation record

Run on the build machine on 2026-12-19 with Node 22.23.2 and npm 10.9.8. Results are copied from the
command output; nothing below was inferred.

## Environment limits found first

- The shell's network proxy refused every outbound connection (github.com, codeload.github.com,
  registry.npmjs.org, the Sepolia RPC): `curl: (56) Proxy CONNECT aborted`.
- So the requested base repository (goal-3809 @ 443cab6) and npm packages (Vite, React, viem,
  TypeScript, Playwright) could not be fetched. The site was rebuilt with zero dependencies (see README).
- The ABI files at launch-3792 @ 26d45bc were read through a web fetch tool (not the shell) and the
  view-function signatures transcribed into `abi/*.json`.
- No browser tool was available in this session.

## Commands and results

| Command | Result |
| --- | --- |
| `npm install --package-lock-only --offline` | ok, lockfile written, 0 packages |
| `npm run typecheck` (`scripts/check.mjs`) | passed: "checked 25 TypeScript files: syntax ok, imports resolve" |
| `tsc --noEmit` | **not run**: TypeScript not installable offline. `scripts/check.mjs` parses every file with Node's type stripper and checks that imports resolve to real exports; it does not check types. |
| `npm run release` (build + release manifest) | passed: "built 20 modules, 24 files, 118979 bytes into dist/" |
| `npm test` | 27 tests, 27 passed, 0 failed |
| `node .imd/reads/skills/design-critic/scripts/taste.mjs --out test/scratch/taste` | **did not run**: "Playwright is not installed where this script can find it"; installing it needs the network that was refused. No probe checks or screenshots exist. |
| Live Sepolia RPC / gateway | **not reached** (network refused). All chain and gateway behavior was tested against mocks. |

## What the tests cover

- `test/core.test.ts`: Keccak-256 (empty-string vector, `transfer(address,uint256)` selector);
  incremental SHA-256 against Node's `crypto`; ABI selectors from canonical signatures; decoding of the
  `getRepo` static tuple, the `getCommit` dynamic tuple, `bytes32[]` pages and a negative `int128`;
  truncated-data rejection. CID parsing (v0/v1, raw/dag-pb) and rejection of HTTP, IPNS and CID paths.
  Raw-block verification, tamper rejection, >1 MiB rejection; dag-pb UnixFS reassembly from verified
  leaves and a tampered leaf. Arweave: a generated RSA-PSS key signs a format-2 deep hash; good data
  passes, tampered data, a forged `data_root` and a wrong ID fail. Manifest validator: valid manifest,
  `minVramGb: null`, wrong schema, bad mergeParents, bad sha256, bad links, >1 MiB, invalid JSON, the
  nine source types in order, magnet links (v1 and v2). Settings overrides with per-field fallback.
  Hash router.
- `test/hub.test.ts` (mocked JSON-RPC that decodes real calldata by selector and returns real ABI
  encodings; mocked trustless gateway): explorer paging and head-manifest verification, rejected
  wrong-schema manifest, only `eth_call` sent (no `eth_getLogs`), filters by relation, format,
  quantization and VRAM; lookup by slug, repoId, commitHash and misses; README sha256 match and
  mismatch; claims grouped by registry; **commit mismatch**: a commit from another repo, an unknown
  commit and a malformed hash are refused, and only `repoOfCommit` is called before refusing; staking
  roles/tokens; immutable commit caching; source labels and "unverified mirror".
- `test/views.test.ts`: renders each view into a minimal DOM shim (not a browser) and drives the
  primary interactions: search submit to repo, to commit, and a miss; relation filter; model card
  content (roles, verified README, history with parents, lineage, unverified merge parents); files tab
  (build tab, sizes, SHA256 copy, magnet, CLI command, unverified mirror); reputation tab warning,
  grouped claims and the mismatch refusal on both reputation and files tabs; staking frozen notice;
  settings validation.
- `test/dist.test.ts`: `dist/index.html` has title, description, og:title, og:image, favicon and only
  `./` URLs; every module import in `dist/` resolves; no `eth_getLogs` string ships; no CSS width over
  320px outside media queries; at most six type sizes; and the export served under `/ipfs/bafytest/`
  returns 200 for every file and every URL in `index.html`.

## Not verified (no browser)

- Rendered layout at 320, 390 and 1440 px, horizontal overflow, the header at 320/390, and what the
  first screen at 390 shows. The source is built for it (two-row header with wrapping nav, one-row
  search with a non-shrinking submit, `overflow-wrap: anywhere` on hashes, single-column cards under
  480px), but none of this was observed.
- Contrast ratios (no values were measured), focus ring visibility, dark mode rendering.
- Real clipboard, real fetch streaming for the in-browser hash, IndexedDB in a browser.
- Behavior against the live Sepolia contracts and real IPFS/Arweave gateways (including their CORS and
  `?format=raw` support).

## Better Interface review

Pinned guide: `.imd/reads/skills/better-interface/REFERENCE.md`. Read: contents, the unattended
workflow section, and the core principles and "Before you finish" tables of all six domains, plus
`document-web-design`. Coverage was the without-a-browser checks only; every with-a-browser check is
unperformed.

| Domain | Checked (source) | Findings and fixes |
| --- | --- | --- |
| Accessibility | Native elements, labels on every input/select, `role="search"`, live regions, focus, skip link, landmarks, tab semantics | Repo sections were links with `role="tab"` (fake tabs). Fixed: now `nav` with `aria-current="page"` (`src/views/repo.ts:34`). Hover styles weren't gated, so they'd stick after a tap. Fixed with `@media (hover: hover)` (`src/styles.css:160`). Settings errors didn't point at the field. Fixed: `aria-invalid` and focus on the first bad field (`src/views/other.ts:65`). Programmatic h1 focus would show a ring on route change. Fixed: `src/styles.css:52`. Build tabs keep real ARIA tabs with arrow keys. |
| Layout | Header at narrow widths, search row, logical properties, overflow of long hashes, breakpoints | Skip link used physical `left`. Fixed: `inset-inline-start` (`src/styles.css:54`). Header uses two rows with wrapping nav; search row can't push its button off-screen. |
| Writing | Verb-first buttons, empty states, error text, placeholders | Empty filter result didn't say what to do next. Fixed: "Clear a filter or load more models." (`src/views/explorer.ts:77`). Placeholder is an example (`org/model, repoId or commit hash`) and a visible label exists. |
| Typography | Scale, weights, tracking, caps, wrapping | Relation enum values (BASE, FINETUNE…) showed as all-caps text in cards. Fixed: readable labels with enum values kept in the filter (`src/views/explorer.ts:113`, `:123`; `src/views/repo.ts:70`, `:114`). Added `text-wrap: pretty` to paragraphs (`src/styles.css:51`). Five sizes, two weights, no letter-spacing. |
| Colors | Tokens vs raw values, status vs accent hues | Raw hex for primary hover and input border. Fixed: `--accent-hover`, `--line-strong` tokens with dark-mode values (`src/styles.css:10`, `:38`, `:82`). Warnings use amber, errors red, accent green: distinct hues. Contrast not measured. |
| UI | States (hover, focus, disabled, loading, empty, error), motion | Only `background-color`/`border-color` transitions, 120ms, disabled under reduced motion. Loading, empty and error states exist for every async panel. |

Remaining limitations: the five design rules the probe measures first (first screen at 390,
headline ≤ 6 words: "Browse open model weights", no eyebrows, ≤ 6 type sizes, share tags) are met in
source, but the probe could not confirm them. Some acronyms (README, SHA256, VRAM, the frozen notice
IDs) stay uppercase because they are names, and the probe's casing check may count them.
