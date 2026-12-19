#!/usr/bin/env node
// Verifies dist/ against release/manifest.json using Node built-ins only.
// Exit 0 only when dist/ holds exactly the manifest's files with matching
// sizes and sha256 digests, and dist/index.html refers to assets by relative URLs.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const distDir = join(root, 'dist');
const problems = [];
const fail = (msg) => problems.push(msg);

let manifest;
try {
  manifest = JSON.parse(readFileSync(join(root, 'release', 'manifest.json'), 'utf8'));
} catch (err) {
  console.error(`cannot read release/manifest.json: ${err.message}`);
  process.exit(1);
}
if (!manifest || !Array.isArray(manifest.files)) {
  console.error('release/manifest.json has no "files" array');
  process.exit(1);
}

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.isFile()) out.push(relative(root, full).split(sep).join('/'));
    else fail(`not a regular file: ${relative(root, full).split(sep).join('/')}`);
  }
  return out;
}

let actual = [];
try {
  if (!statSync(distDir).isDirectory()) throw new Error('not a directory');
  actual = walk(distDir);
} catch (err) {
  fail(`dist/ missing or unreadable: ${err.message}`);
}
const actualSet = new Set(actual);
const expected = new Map();
for (const f of manifest.files) {
  if (!f || typeof f.path !== 'string' || !f.path.startsWith('dist/')) {
    fail(`bad manifest entry: ${JSON.stringify(f)}`);
    continue;
  }
  if (expected.has(f.path)) fail(`duplicate manifest entry: ${f.path}`);
  expected.set(f.path, f);
}

for (const [path, f] of expected) {
  if (!actualSet.has(path)) {
    fail(`missing: ${path}`);
    continue;
  }
  const bytes = readFileSync(join(root, path));
  if (bytes.length !== f.size) fail(`size mismatch: ${path} expected ${f.size} got ${bytes.length}`);
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (digest !== String(f.sha256).toLowerCase()) fail(`sha256 mismatch: ${path} expected ${f.sha256} got ${digest}`);
}
for (const path of actual) if (!expected.has(path)) fail(`unexpected file: ${path}`);

// index.html must reference its assets by relative URLs.
const indexPath = join(distDir, 'index.html');
let html = null;
try {
  html = readFileSync(indexPath, 'utf8');
} catch {
  fail('dist/index.html missing');
}
if (html !== null) {
  const refs = [...html.matchAll(/\b(?:src|href)\s*=\s*["']([^"']*)["']/gi)].map((m) => m[1]);
  if (refs.length === 0) fail('dist/index.html references no assets');
  for (const ref of refs) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(ref) || ref.startsWith('//') || ref.startsWith('/')) {
      fail(`non-relative URL in dist/index.html: ${ref}`);
      continue;
    }
    if (ref.startsWith('#')) continue;
    const target = ref.split(/[?#]/)[0];
    const resolved = relative(root, resolve(distDir, target)).split(sep).join('/');
    if (!resolved.startsWith('dist/') || !actualSet.has(resolved)) {
      fail(`dist/index.html refers to a file not in dist/: ${ref}`);
    }
  }
}

if (problems.length) {
  for (const p of problems) console.error(p);
  console.error(`FAIL: ${problems.length} mismatch(es)`);
  process.exit(1);
}
console.log(`OK: dist/ matches release/manifest.json (${expected.size} files, built from ${manifest.commit})`);
