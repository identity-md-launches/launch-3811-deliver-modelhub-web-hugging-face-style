// Dependency-free production build: strips TypeScript types with Node's built-in
// module.stripTypeScriptTypes (Node >= 22.13), rewrites .ts import specifiers to .js and
// writes a static export to dist/ with only relative URLs.
import { stripTypeScriptTypes } from 'node:module';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'src');
const out = join(root, 'dist');
const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
export function compile(code, file) {
  const js = stripTypeScriptTypes(code, { mode: 'strip', sourceUrl: file });
  return js.replace(/((?:from|import)\s*\(?\s*['"])(\.{1,2}\/[^'"]+)\.ts(['"])/g, '$1$2.js$3');
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, 'assets'), { recursive: true });
  let n = 0;
  for (const f of walk(src)) {
    const rel = relative(src, f);
    if (f.endsWith('.ts')) {
      const dest = join(out, 'assets', rel.replace(/\.ts$/, '.js'));
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, compile(readFileSync(f, 'utf8'), rel));
      n++;
    } else if (f.endsWith('.css')) cpSync(f, join(out, rel));
  }
  cpSync(join(root, 'index.html'), join(out, 'index.html'));
  if (existsSync(join(root, 'public'))) cpSync(join(root, 'public'), out, { recursive: true });
  const html = readFileSync(join(out, 'index.html'), 'utf8');
  for (const m of html.matchAll(/(?:src|href|content)="(\.\/[^"]+)"/g)) if (!existsSync(join(out, m[1]))) throw new Error(`index.html references missing ${m[1]}`);
  if (/(?:src|href)="\/(?!\/)/.test(html)) throw new Error('index.html has a root-absolute URL; use ./ paths');
  const files = walk(out).map((f) => relative(out, f)).sort();
  const listing = files.map((f) => ({ path: f, bytes: statSync(join(out, f)).size, sha256: createHash('sha256').update(readFileSync(join(out, f))).digest('hex') }));
  const total = listing.reduce((a, f) => a + f.bytes, 0);
  console.log(`built ${n} modules, ${files.length} files, ${total} bytes into dist/`);
  if (process.argv.includes('--release')) {
    const manifestPath = join(root, 'release', 'manifest.json');
    const prev = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : {};
    delete prev.files; delete prev.totalBytes;
    writeFileSync(manifestPath, JSON.stringify({ ...prev, name: 'modelhub-web', version: JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version, entry: 'dist/index.html', totalBytes: total, files: listing.map((f) => ({ ...f, path: `dist/${f.path}` })) }, null, 2) + '\n');
    console.log('updated release/manifest.json');
  }
}
