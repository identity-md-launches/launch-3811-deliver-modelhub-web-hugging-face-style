# Manifest byte parsing

`parseManifestBytes(bytes: Uint8Array): Manifest` retains its public signature and
all existing exports from `index.ts`. It checks the inclusive 1,048,576-byte limit
before fatal UTF-8 decoding, refuses a leading BOM, then parses strict JSON and
runs the existing schema validator. Syntax and duplicate-key failures are
`ManifestError`s at `manifest`, with a character offset in the message.

The internal tokenizer/parser (`json.ts`, not re-exported from `index.ts`) keeps
a separate set of decoded keys for each object. Unicode escapes, escaped slashes,
quotes, backslashes and surrogate pairs are decoded before comparison; names in
separate objects can repeat. Native `JSON.parse` only decodes individual string
tokens, never objects. `__proto__` is created as an ordinary own property. Input
length bounds scanning and allocation; recursion is capped at 64 containers,
well beyond the schema's seven container levels. Malformed syntax, trailing
input and excessive nesting fail explicitly. No regex is used to find keys.

Parity reference: [modelhub-cli manifest.py at
48cec2e876c011aacd737fab315f1027898f7ea3](https://github.com/identity-md-launches/goal-3795-build-python-3-11-cli/blob/48cec2e876c011aacd737fab315f1027898f7ea3/src/modelhub_cli/manifest.py),
especially `_load_json`, `_reject_duplicate_keys`, and `validate_manifest`.
Schema rules are unchanged, including the web validator's existing allowance
for `readme.content` embedded by CLI pinning. `readmeText` still returns content
only after the SHA-256 digest matches. `parseImmutableId` is unchanged.

JavaScript size fields remain numbers: integers above `2^53 - 1` are rejected
instead of accepting Python's arbitrary precision sizes. This preserves the
existing safe-integer policy; it does not provide arbitrary precision numeric
parsing (JSON decimal/exponent tokens use normal JavaScript number semantics).

Fixtures in `manifest.test.ts` are test-only, not live model data. Check from the
repository root:

```sh
npm run typecheck && npm test -- src/manifest/manifest.test.ts
```
