// Renders every view into a minimal DOM shim against the mocked RPC and gateway, then drives the
// primary interactions (search submit, filters, build tabs, settings validation). This is not a
// browser: layout, CSS and real event dispatch are not exercised here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Hub } from '../src/lib/hub.ts';
import { memoryKV } from '../src/lib/cache.ts';
import { DEFAULTS } from '../src/lib/settings.ts';
import { makeWorld, mockRpc, mockGateway, h32, addr } from './fixtures.ts';

type Listener = (ev: { preventDefault(): void; key?: string }) => unknown;
class FakeNode {
  children: FakeNode[] = [];
  attrs = new Map<string, string>();
  listeners = new Map<string, Listener[]>();
  text = '';
  tag: string;
  className = '';
  hidden = false; disabled = false; value = ''; tabIndex = 0;
  constructor(tag: string, text = '') { this.tag = tag; this.text = text; }
  setAttribute(k: string, v: string) { this.attrs.set(k, v); if (k === 'value') this.value = v; }
  getAttribute(k: string) { return this.attrs.get(k) ?? null; }
  addEventListener(t: string, f: Listener) { this.listeners.set(t, [...(this.listeners.get(t) ?? []), f]); }
  appendChild(c: FakeNode) { this.children.push(c); return c; }
  replaceChildren(...c: FakeNode[]) { this.children = c; }
  focus() { /* noop */ }
  get textContent(): string { return this.text + this.children.map((c) => c.textContent).join(''); }
  set textContent(v: string) { this.text = v; this.children = []; }
  all(): FakeNode[] { return [this, ...this.children.flatMap((c) => c.all())]; }
  querySelector(sel: string) { return this.all().find((n) => n.tag === sel) ?? null; }
  find(pred: (n: FakeNode) => boolean) { return this.all().find(pred); }
  async fire(type: string, ev: Partial<{ key: string }> = {}) { for (const f of this.listeners.get(type) ?? []) await f({ preventDefault() {}, ...ev }); }
}
const g = globalThis as Record<string, unknown>;
g.document = { createElement: (t: string) => new FakeNode(t), createTextNode: (t: string) => new FakeNode('#text', t) };
g.location = { hash: '', search: '' };
const settle = () => new Promise((r) => setTimeout(r, 30));

const { renderExplorer } = await import('../src/views/explorer.ts');
const { renderRepo } = await import('../src/views/repo.ts');
const { renderStaking, renderSettings } = await import('../src/views/other.ts');
function hub() {
  const world = makeWorld();
  return new Hub(DEFAULTS, memoryKV, { rpcFetch: mockRpc(world).fetcher, http: mockGateway(world).http as never });
}

test('explorer: first screen has heading, search form and ownerless slugs; search submit navigates', async () => {
  const root = new FakeNode('main');
  await renderExplorer(root as unknown as HTMLElement, hub());
  await settle();
  const text = root.textContent;
  assert.match(text, /Browse open model weights/);
  assert.match(text, /acme\/tiny-llama/);
  assert.equal((text.match(/registry: ownerless/g) ?? []).length, 3, 'shown beside every slug');
  assert.match(text, /3 shown of 3 loaded · 3 registered/);
  const input = root.find((n) => n.tag === 'input' && n.attrs.get('id') === 'q')!;
  const form = root.find((n) => n.tag === 'form')!;
  input.value = 'bob/tiny-llama-lora';
  await form.fire('submit');
  assert.equal((g.location as { hash: string }).hash, `#/repo/${h32(0xa2)}`);
  input.value = h32(0xc1);
  await form.fire('submit');
  assert.equal((g.location as { hash: string }).hash, `#/repo/${h32(0xa1)}?commit=${h32(0xc1)}`);
  input.value = 'nobody/none';
  await form.fire('submit');
  assert.match(form.textContent, /No repo or commit matches/);
  // relation filter
  const rel = root.find((n) => n.attrs.get('id') === 'f-rel')!;
  rel.value = 'ADAPTER';
  await rel.fire('change');
  assert.match(root.textContent, /1 shown of 3 loaded/);
});

test('repo card shows roles, verified README, history with parents, lineage and unverified merge parents', async () => {
  const root = new FakeNode('main');
  const hb = hub();
  await renderRepo(root as unknown as HTMLElement, hb, h32(0xa1), 'card', new URLSearchParams());
  await settle();
  const t = root.textContent;
  for (const s of ['registry: ownerless', 'First-come slugs prove nothing', 'Owner', 'Maintainer', 'Pending owner', 'Role epoch', 'sha256 verified', 'Tiny Llama', 'Commit history', '#1', 'parent', 'A parent never endorses a derivative', 'bob/tiny-llama-lora'])
    assert.ok(t.includes(s), `missing ${s}`);
  const lora = new FakeNode('main');
  await renderRepo(lora as unknown as HTMLElement, hb, h32(0xa2), 'card', new URLSearchParams());
  await settle();
  assert.match(lora.textContent, /unverified claim/);
  assert.match(lora.textContent, /acme\/tiny-llama/);
});

test('files tab: build tabs, sizes, SHA256 copy, magnet, CLI verify, unverified mirror label', async () => {
  const root = new FakeNode('main');
  await renderRepo(root as unknown as HTMLElement, hub(), h32(0xa1), 'files', new URLSearchParams());
  await settle();
  const t = root.textContent;
  for (const s of ['modelhub-cli manifest verify b', 'q4 · gguf Q4_K_M', 'model.gguf', '11 B', 'Copy SHA256', 'Open magnet', 'gopher (unverified mirror)', 'Hash in browser'])
    assert.ok(t.includes(s), `missing ${s}`);
  assert.ok(root.find((n) => n.tag === 'a' && (n.attrs.get('href') ?? '').startsWith('magnet:?xt=urn:btih:')));
});

test('reputation tab: warning, grouped claims, and refusal of a commit from another repo', async () => {
  const root = new FakeNode('main');
  const hb = hub();
  await renderRepo(root as unknown as HTMLElement, hb, h32(0xa1), 'reputation', new URLSearchParams());
  await settle();
  const t = root.textContent;
  assert.match(t, /Claims, not audits/);
  assert.match(t, /Anyone can deploy/);
  assert.match(t, /Attestations \(1\)/);
  assert.match(t, /mmlu -12.34/);
  const bad = new FakeNode('main');
  await renderRepo(bad as unknown as HTMLElement, hb, h32(0xa1), 'reputation', new URLSearchParams(`commit=${h32(0xd1)}`));
  await settle();
  assert.match(bad.textContent, /belongs to repo/);
  assert.doesNotMatch(bad.textContent, /Attestations/);
  const badFiles = new FakeNode('main');
  await renderRepo(badFiles as unknown as HTMLElement, hb, h32(0xa1), 'files', new URLSearchParams(`commit=${h32(0xd1)}`));
  await settle();
  assert.match(badFiles.textContent, /belongs to repo/);
});

test('staking shows roles, tokens and the permanent frozen notice; settings rejects bad input', async () => {
  const root = new FakeNode('main');
  await renderStaking(root as unknown as HTMLElement, hub());
  const t = root.textContent;
  assert.match(t, /Frozen \(v1 held\): REL-01, same-commit voting, SS-02, SS-06/);
  for (const s of ['Owner', 'Treasury', 'Dispute resolver', 'Dispute threshold', 'Supported tokens (1)', 'minimum stake 1.000000']) assert.ok(t.includes(s), `missing ${s}`);
  const st = new FakeNode('main');
  let saved = false;
  renderSettings(st as unknown as HTMLElement, DEFAULTS, () => { saved = true; });
  st.find((n) => n.attrs.get('id') === 's-registry')!.value = 'nope';
  await st.find((n) => n.tag === 'form')!.fire('submit');
  assert.equal(saved, false);
  assert.match(st.textContent, /registry must be a 0x address/);
  assert.ok(addr(1));
});
