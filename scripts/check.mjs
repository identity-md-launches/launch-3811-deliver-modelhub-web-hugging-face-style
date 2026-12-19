// Static source check used as `npm run typecheck` on machines without the TypeScript compiler.
// It parses every .ts file with Node's type stripper (syntax + erasable-only TS), then checks that
// every relative import resolves and every named import is exported by its target module.
// It is NOT a full type check; run `npx tsc --noEmit` (tsconfig.json is provided) where tsc is installed.
import { stripTypeScriptTypes } from 'node:module';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const files = [...walk(join(root, 'src')), ...walk(join(root, 'test')).filter((f) => !f.includes('scratch'))].filter((f) => f.endsWith('.ts'));
const errors = [];
const exportsOf = new Map();
for (const f of files) {
  const code = readFileSync(f, 'utf8');
  try { stripTypeScriptTypes(code, { mode: 'strip' }); } catch (e) { errors.push(`${relative(root, f)}: ${e.message.split('\n')[0]}`); }
  const names = new Set();
  for (const m of code.matchAll(/export\s+(?:async\s+)?(?:const|let|function|class|interface|type)\s+([A-Za-z0-9_$]+)/g)) names.add(m[1]);
  exportsOf.set(f, names);
}
for (const f of files) {
  const code = readFileSync(f, 'utf8');
  for (const m of code.matchAll(/import\s+(type\s+)?\{([^}]*)\}\s+from\s+['"](\.{1,2}\/[^'"]+)['"]/g)) {
    const target = resolve(dirname(f), m[3]);
    if (!existsSync(target)) { errors.push(`${relative(root, f)}: cannot resolve ${m[3]}`); continue; }
    const names = exportsOf.get(target);
    for (const raw of m[2].split(',')) {
      const name = raw.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0];
      if (name && names && !names.has(name)) errors.push(`${relative(root, f)}: ${m[3]} does not export ${name}`);
    }
  }
}
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
console.log(`checked ${files.length} TypeScript files: syntax ok, imports resolve`);
