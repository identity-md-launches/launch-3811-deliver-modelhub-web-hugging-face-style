# DESIGN.md: modelhub-web

Extracted from the implemented source: `src/styles.css` (tokens and every style), `index.html`
(shell), `src/ui/dom.ts` (component helpers) and `src/views/*.ts` (patterns). No browser-computed
styles were observed in this run, so everything here is from source, not from rendering.

## Overview

A quiet, document-like registry browser for people choosing model weights: researchers, operators
and agents checking provenance before they download. Density is medium: lists of cards on the
explorer, key/value panels on a repo page. The hierarchy is: one page heading, short plain lede, the
main control (search) directly below, then data. Warnings about trust ("registry: ownerless",
"unverified claim", "Claims, not audits") are part of the content, styled as amber tags or notes, never
hidden behind tooltips. Hashes and addresses are monospace, shortened with an ellipsis and always
paired with a Copy button.

## Colors

All colors are custom properties on `:root` in `src/styles.css` (hex notation). A dark set overrides
the same names under `prefers-color-scheme: dark`.

| Token | Light | Dark | Job |
| --- | --- | --- | --- |
| `--bg` | `#f6f7f4` | `#121514` | Page background, command/code wells |
| `--surface` | `#ffffff` | `#1a1e1c` | Header, cards, panels, inputs |
| `--text` | `#1b1f1d` | `#e8ece9` | Body and heading text |
| `--muted` | `#545f59` | `#a7b1ab` | Secondary text, labels in key/value lists, inactive nav |
| `--line` | `#d9ddd8` | `#333a36` | Card/panel borders, separators |
| `--line-strong` | `#8b958f` | `#6f7a74` | Input and select borders |
| `--accent` | `#1f5f4a` | `#7fd1b0` | Links, primary button, active nav/tab underline, logo tile |
| `--accent-ink` | `#ffffff` | `#0d1a14` | Text on the accent fill |
| `--accent-hover` | `#174a39` | `#a3e0c7` | Primary button hover (hover-capable devices only) |
| `--accent-soft` | `#e3efe9` | `#1f3a2f` | Neutral tags, info notes |
| `--warn-bg` / `--warn-ink` | `#fff3dc` / `#6a4300` | `#3a2d12` / `#f5d28f` | Trust warnings: ownerless tag, unverified claims, frozen notice |
| `--error-bg` / `--error-ink` | `#fdeaea` / `#8a1c1c` | `#3b1717` / `#ffb4b4` | Error notes, invalid inputs, hash mismatch |
| `--ok-ink` | `#1d5a45` | `#8fe0bf` | "sha256 verified", "head", hash match |
| `--focus` | `#1b5fd1` | `#8ab4ff` | 2px focus outline on every focusable element |

Contrast ratios were not measured in a browser in this run (see `docs/VALIDATION.md`).

## Typography

- Families: `--sans` = `system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`;
  `--mono` = `ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`. No web fonts are shipped.
- Weights: 400 (body) and 600 (headings, labels, buttons, active nav).
- Scale, five sizes (tokens): `--fs-sm` 0.8125rem (13px: help text, tags, code, hashes),
  `--fs-body` 0.9375rem (15px), `--fs-lg` 1.0625rem (17px: lede, h3, brand, card titles),
  `--fs-h2` 1.25rem (20px), `--fs-h1` 1.75rem (28px; drops to `--fs-h2` under 480px).
- Line height 1.55 body, 1.25 headings. No letter-spacing anywhere; no all-caps styling.
- Headings use `text-wrap: balance`, paragraphs `text-wrap: pretty`. Lede measure capped at 62ch.
- Long hashes, slugs and paths use `overflow-wrap: anywhere` so they never force horizontal scroll.

## Layout

- Spacing tokens: `--space-1..6` = 4, 8, 12, 16, 24, 32 px. Gaps inside groups use 8–12, between
  panels 16, between page sections 24.
- Content width: `--max` 1120px, centered, 16px inline padding (`.bar`, `.nav`, `.main`, footer).
- Header (`.site-header`): two rows so it never overflows at 320px. Row 1 `.bar` = brand + network
  label (`space-between`). Row 2 `.nav` = four links that wrap (`flex-wrap`), each 44px tall.
- Explorer: `.intro` (h1, lede, search) then `.browse`. Filters are an auto-fit grid
  (`minmax(140px, 1fr)`); the repo list is an auto-fill grid (`minmax(300px, 1fr)`), one column under 480px.
- Search (`.search-row`): input `flex: 1 1 auto; min-width: 0` and the submit button `flex: none` on one
  row at every width, so both stay visible at 320px.
- Repo page: breadcrumb, header, section nav (`.tabs`, horizontally scrollable if it ever overflows),
  then `.grid-2`: one column by default, `1.6fr / 1fr` from 900px.
- Key/value lists (`.kv`): two columns (`max-content / 1fr`), stacked under 420px.
- Breakpoints: 420 (kv stacking), 480 (single-column cards, smaller h1), 900 (two-column repo page).

## Elevation & Depth

Flat. No shadows. Surfaces separate by tone (`--bg` page vs `--surface` cards) plus a 1px `--line`
border. Lists inside panels use top borders between rows, never nested cards. The only stacked layer
is the skip link (`z-index: 10`).

## Shapes

`--radius` 8px on cards, panels, notes, inputs, buttons and code wells; tags are pills (999px).
Active nav items and tabs use a 2px bottom border in `--accent` rather than a filled shape.

## Components

| Component | Source | Use and variants | States |
| --- | --- | --- | --- |
| Button | `.btn` in `styles.css`; created in views | `.btn` neutral, `.btn-primary` main action (one per view), `.btn-sm` 32px for row actions, `.btn-quiet` transparent | hover (hover devices), `:focus-visible` ring, `:disabled` 0.6 opacity during work |
| Copy button | `copyButton()` `src/ui/dom.ts` | Beside every hash, address, command and source | Label flips to "Copied" / "Copy failed" for 1.6s; `aria-label` names the value |
| Hash / address | `mono()`, `addressEl()` `src/ui/dom.ts` | Shortened mono text, full value in `title` | none |
| Tag | `.tag`, `.tag-soft`, `.tag-warn`, `.tag-ok` | Relation, formats, "registry: ownerless" (warn), "unverified claim" (warn), "sha256 verified" (ok) | static |
| Note | `status()` `src/ui/dom.ts`; `.note-info/warn/error/ok` | Inline notices; errors use `role="alert"`, others `role="status"` | static |
| Search form | `searchForm()` `src/views/explorer.ts` | Label, input, submit, live help line | Empty input focuses and explains; busy disables submit; no match explains |
| Slug line | `slugLine()` `src/views/explorer.ts` | Slug + "registry: ownerless" + owner address; required wherever a slug appears | static |
| Repo card | `card()` `src/views/explorer.ts` | Explorer list item | link focus ring |
| Panel | `.panel` | Titled section with h2 on the repo/staking pages | loading/error/empty text inside |
| Key/value list | `dl()` `src/views/repo.ts`, `.kv` | Roles, hardware, build facts | stacks at 420px |
| Section nav | `.tabs` + `.tab` links in `renderRepo()` | Model card / Files / Reputation as separate hash routes, `aria-current="page"` | active underline |
| Build tabs | `.tabs-sub` in `renderFiles()` | Real ARIA tabs (`role="tab"`), ArrowLeft/ArrowRight move between builds, roving tabindex | `aria-selected` |
| Shard row | `shardView()` `src/views/repo.ts` | Path, size, sha256 + copy, sources, streaming-hash button | Progress %, match (ok ink) or mismatch (error ink) via polite live text |

Loading text is "Loading from Sepolia…" in a polite status region (`loading()`). Route changes move
focus to the new `h1` (`src/main.ts`).

## Do's and Don'ts

- Do start a new page from `mount(main, h('h1', …), h('p', { class: 'lede' }, …), …)` with `.panel` sections.
- Do show any slug through `slugLine()` so "registry: ownerless" and the owner address travel with it.
- Do style trust warnings with `.tag-warn` / `status('warn', …)`; never use the accent for a warning.
- Do add colors as role tokens in `:root` (and the dark block); don't drop raw hex into rules.
- Do keep to the five `--fs-*` sizes and the two weights.
- Don't nest a `.panel` inside a `.panel` or add shadows; separate rows with `--line` borders.
- Don't put hover styles outside `@media (hover: hover)`; don't use `transition: all`.
- Don't render untrusted text with `innerHTML`; use `h()` and `renderMarkdown()`.

Recipe for one more page: add a branch in `route()` in `src/main.ts`, a nav entry in `NAV` if it is
top-level, a `renderX(root, hub)` in `src/views/`, read data through a `Hub` method (view calls only),
and render with `h1`, `.lede`, `.panel`, `.kv`, `.btn` and `status()`.
