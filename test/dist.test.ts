// Checks the committed static export: relative URLs, share metadata, module graph, and that every
// asset loads when dist/ is served under an IPFS-gateway-style subpath (/ipfs/<cid>/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import { serve } from '../scripts/preview.mjs';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const html = readFileSync(join(dist, 'index.html'), 'utf8');

test('index.html has share metadata and only relative asset URLs', () => {
  assert.match(html, /<title>[^<]{10,}<\/title>/);
  for (const re of [/name="description" content="[^"]+"/, /property="og:title" content="[^"]+"/, /property="og:image" content="\.\/og\.png"/, /rel="icon" href="\.\/favicon\.svg"/, /name="viewport"/])
    assert.match(html, re);
  for (const m of html.matchAll(/(?:src|href)="([^"#]+)"/g)) assert.ok(m[1].startsWith('./'), `relative URL expected, got ${m[1]}`);
});

test('every module import in dist resolves to a shipped file; no .ts specifiers or eth_getLogs', () => {
  const js = walk(dist).filter((f) => f.endsWith('.js'));
  assert.ok(js.length >= 15);
  for (const f of js) {
    const code = readFileSync(f, 'utf8');
    assert.ok(!/eth_getLogs/.test(code), `${f} must not call eth_getLogs`);
    for (const m of code.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) {
      assert.ok(m[1].startsWith('./') || m[1].startsWith('../'), `${f}: bare import ${m[1]}`);
      assert.ok(m[1].endsWith('.js'), `${f}: ${m[1]}`);
      assert.ok(existsSync(resolve(dirname(f), m[1])), `${f}: missing ${m[1]}`);
    }
  }
});

test('CSS keeps 320px layouts free of fixed widths wider than the viewport', () => {
  const css = readFileSync(join(dist, 'styles.css'), 'utf8').replace(/@media[^{]+/g, '');
  for (const m of css.matchAll(/(?<![-\w])(width|min-width)\s*:\s*(\d+)px/g)) assert.ok(Number(m[2]) <= 320, `${m[0]} would overflow at 320px`);
  assert.ok(!/transition:\s*all/.test(css));
  const sizes = new Set([...css.matchAll(/--fs-[a-z0-9]+:\s*([\d.]+rem)/g)].map((m) => m[1]));
  assert.ok(sizes.size <= 6, `type scale has ${sizes.size} sizes`);
});

test('the export serves from a gateway subpath with every referenced asset', async () => {
  const server = serve(0);
  await new Promise((r) => server.once('listening', r));
  const port = (server.address() as AddressInfo).port;
  try {
    const base = `http://127.0.0.1:${port}/ipfs/bafytest/`;
    const page = await fetch(base);
    assert.equal(page.status, 200);
    const files = walk(dist).map((f) => f.slice(dist.length));
    for (const f of files) {
      const r = await fetch(new URL(f, base));
      assert.equal(r.status, 200, f);
    }
    for (const m of html.matchAll(/(?:src|href|content)="(\.\/[^"]+)"/g)) assert.equal((await fetch(new URL(m[1], base))).status, 200, m[1]);
  } finally { server.close(); }
});
