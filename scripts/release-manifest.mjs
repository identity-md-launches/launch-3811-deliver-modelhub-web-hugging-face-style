#!/usr/bin/env node
// Writes release/manifest.json for the current dist/: every file's path, size and sha256,
// plus the network, contracts and base commit this export was built for.
// Usage: npm run build && node scripts/release-manifest.mjs && node release/verify.mjs
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]);
const files = walk(join(root, 'dist')).map((full) => {
  const bytes = readFileSync(full);
  return {
    path: relative(root, full).split(sep).join('/'),
    size: bytes.byteLength,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}).sort((a, b) => a.path.localeCompare(b.path));
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const manifest = {
  name: pkg.name,
  version: pkg.version,
  commit: 'working tree based on 443cab6d99c08192a59baf1bba58792fef0be670 (revision 2)',
  baseCommit: '443cab6d99c08192a59baf1bba58792fef0be670',
  baseRepository: 'github.com/identity-md-launches/goal-3809-build-modelhub-web-static-ipfs-deployabl',
  abiSource: 'github.com/identity-md-launches/launch-3792-deploy-goal-s-three-contracts abi/*.json @ 26d45bc689fe20edbc608eb0ce85fbf14816e75d',
  chainId: 11155111,
  network: 'Ethereum Sepolia',
  contracts: {
    ModelRegistry: '0x733e096be00cd6c20ef0ee06258f4bf48ff3324b',
    AgentReputationAdapter: '0xfd79f7f9e45f8cdafa5950c000f3a83a83fac026',
    SecurityStaking: '0xbdff2623234cc113f38011cffd5b0eb2c42a5ad5',
  },
  manifestSchema: 'modelhub.manifest/1',
  routing: 'hash',
  assetUrls: 'relative',
  buildCommand: 'npm ci && npm run build && node scripts/release-manifest.mjs',
  node: process.version,
  entry: 'dist/index.html',
  totalBytes: files.reduce((n, f) => n + f.size, 0),
  files,
};
writeFileSync(join(root, 'release', 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`release/manifest.json: ${files.length} files, ${manifest.totalBytes} bytes`);
