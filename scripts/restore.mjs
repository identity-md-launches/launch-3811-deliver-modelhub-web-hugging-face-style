import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lock = JSON.parse(await readFile(path.join(root, 'package-lock.json'), 'utf8'));
if (lock.lockfileVersion !== 3 || !lock.packages || !lock.packages['']) {
  throw new Error('Expected a complete npm lockfile v3.');
}

let verified = 0;
for (const [name, entry] of Object.entries(lock.packages)) {
  if (!name || !entry.resolved) continue;
  if (!/^https:\/\//.test(entry.resolved) || !entry.integrity) {
    throw new Error(`Missing HTTPS resolution or integrity for ${name}`);
  }
  if (!/^(sha512|sha384|sha256|sha1)-[A-Za-z0-9+/]+={0,2}(?:\s+(?:sha512|sha384|sha256|sha1)-[A-Za-z0-9+/]+={0,2})*$/.test(entry.integrity)) {
    throw new Error(`Malformed lockfile integrity for ${name}`);
  }
  verified += 1;
}
if (!verified) throw new Error('The lockfile contains no integrity-pinned packages.');

const args = ['ci'];
if (process.argv.includes('--offline')) args.push('--offline');
const result = spawnSync('npm', args, { cwd: root, stdio: 'inherit' });
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
process.stdout.write(`Validated ${verified} integrity-pinned package resolutions from package-lock.json.\n`);
