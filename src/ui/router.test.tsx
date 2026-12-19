import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StrictMode } from 'react';
import { MODEL_RELATIONS, formatRoute, navigate, parseHash, useRoute } from './index';
import type { Bytes32, Route } from './index';
import '../../test/patience';

const repoId: Bytes32 = `0x${'aB'.repeat(32)}`;
const commitHash: Bytes32 = `0x${'cD'.repeat(32)}`;
const noFetch = vi.fn(() => { throw new Error('Tests must not access the network.'); });

beforeEach(() => {
  vi.stubGlobal('fetch', noFetch);
  window.history.replaceState(null, '', '/ipfs/example-directory/index.html?gateway=1#/');
});

afterEach(() => {
  cleanup();
  expect(noFetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const routes: Route[] = [
  { kind: 'explorer', query: {} },
  { kind: 'explorer', query: { q: 'a/b + café & = ? # %', relation: 'FINETUNE', format: 'gguf', quant: 'Q4_K_M', vram: 8.5 } },
  ...MODEL_RELATIONS.map((relation): Route => ({ kind: 'explorer', query: { relation } })),
  { kind: 'explorer', query: { q: '<script>javascript:alert(1)</script>', vram: 0 } },
  { kind: 'model', repoId, tab: 'card' },
  { kind: 'model', repoId, tab: 'files' },
  { kind: 'model', repoId, tab: 'reputation' },
  { kind: 'model', repoId, tab: 'card', commit: commitHash },
  { kind: 'model', repoId, tab: 'files', commit: commitHash },
  { kind: 'model', repoId, tab: 'reputation', commit: commitHash },
  { kind: 'commit', commitHash },
  { kind: 'staking' },
  { kind: 'notFound', hash: '#/unknown?why=missing' },
];

describe('route serialization', () => {
  it.each(routes)('round-trips $kind $tab $query $commit', (route) => {
    expect(parseHash(formatRoute(route))).toEqual(route);
  });

  it('uses only hash paths and serializes filters in a stable order', () => {
    expect(formatRoute(routes[1])).toBe('#/?q=a%2Fb+%2B+caf%C3%A9+%26+%3D+%3F+%23+%25&relation=FINETUNE&format=gguf&quant=Q4_K_M&vram=8.5');
    expect(formatRoute({ kind: 'model', repoId, tab: 'files', commit: commitHash })).toBe(`#/model/${repoId}/files?commit=${commitHash}`);
  });

  it.each(['', '#/', '#/?', '#/?q=&format=&quant=&relation=&vram='])('treats %j as the unfiltered explorer', (hash) => {
    expect(parseHash(hash)).toEqual({ kind: 'explorer', query: {} });
  });

  it('omits empty filter strings and supports decimal and zero VRAM', () => {
    expect(formatRoute({ kind: 'explorer', query: { q: '', format: '', quant: '', vram: 0 } })).toBe('#/?vram=0');
    expect(parseHash('#/?vram=0008.50')).toEqual({ kind: 'explorer', query: { vram: 8.5 } });
  });

  it.each([Number.MIN_VALUE, 1e-8, 1 / 3, 1e21, Number.MAX_VALUE])('round-trips finite VRAM %s without exponent notation', (vram) => {
    const route: Route = { kind: 'explorer', query: { vram } };
    expect(parseHash(formatRoute(route))).toEqual(route);
  });

  it.each([-1, NaN, Infinity, -Infinity])('refuses invalid constructed VRAM %s', (vram) => {
    expect(() => formatRoute({ kind: 'explorer', query: { vram } })).toThrow(TypeError);
  });

  it('refuses malformed constructed IDs, tabs, and query controls', () => {
    expect(() => formatRoute({ kind: 'model', repoId: '0x1234', tab: 'card' })).toThrow(TypeError);
    expect(() => formatRoute({ kind: 'model', repoId, tab: 'card', commit: '0xab' })).toThrow(TypeError);
    expect(() => formatRoute({ kind: 'commit', commitHash: '0xxyz' })).toThrow(TypeError);
    expect(() => formatRoute({ kind: 'model', repoId, tab: 'admin' } as unknown as Route)).toThrow(TypeError);
    expect(() => formatRoute({ kind: 'explorer', query: { q: 'a\u0000b' } })).toThrow(TypeError);
    expect(() => formatRoute({ kind: 'explorer', query: { relation: 'BAD' } } as unknown as Route)).toThrow(TypeError);
  });
});

describe('hostile and unknown hashes', () => {
  const hostile = [
    '#', '#staking', 'staking', '/staking', 'https://other.invalid/#/staking', 'javascript:alert(1)',
    '#//staking', '#/staking/', '#/STAKING', '#/staking?x=1', '#/staking#/', '#/../staking',
    '#/%73taking', '#/%2e%2e/staking', '#/model', '#/model/0x1234', `#/model/${repoId}/extra`,
    `#/model/${repoId}/files/more`, `#/model/${repoId}/`, `#/model/${repoId.replace('0x', '0X')}`,
    `#/model/${'f'.repeat(64)}`, `#/model/0x${'g'.repeat(64)}`, `#/model/0x${'a'.repeat(63)}`,
    `#/model/0x${'a'.repeat(65)}`, `#/model/%30x${'a'.repeat(64)}`, `#/model/${repoId}%2ffiles`,
    `#/model/${repoId}?commit=`, `#/model/${repoId}?commit=0xab`, `#/model/${repoId}?q=x`,
    `#/model/${repoId}?commit=${commitHash}&commit=${commitHash}`, `#/model/${repoId}?commit=%zz`,
    '#/commit/0xab', `#/commit/${commitHash}/files`, `#/commit/${commitHash}?commit=${commitHash}`,
    '#/?relation=base', '#/?relation=unknown', '#/?relation=5', '#/?vram=-1', '#/?vram=NaN',
    '#/?vram=Infinity', '#/?vram=1e2', '#/?vram=0x10', '#/?vram=+8', '#/?vram=.5', '#/?vram=8.',
    '#/?q=x&q=y', '#/?q=x&%71=y', '#/?__proto__=x', '#/?redirect=https://other.invalid',
    '#/?q=%', '#/?q=%GG', '#/?q=%C0%AF', '#/?q=%ED%A0%80', '#/?q=%E0%A4%A',
    '#/?q=%00', '#/?q=%0A', '#/?q=%7f', '#/?q=a\nb', '#/staking\u0000', '#/\\staking',
  ];
  it.each(hostile)('preserves %j as notFound without throwing', (hash) => {
    expect(parseHash(hash)).toEqual({ kind: 'notFound', hash });
    expect(formatRoute(parseHash(hash))).toBe(hash);
  });

  it('treats encoded separators as query data, never as a new path or key', () => {
    expect(parseHash('#/?q=%23%2Fstaking%3Fx%3D1%26relation%3DMERGE')).toEqual({
      kind: 'explorer', query: { q: '#/staking?x=1&relation=MERGE' },
    });
  });
});

describe('browser navigation and subscription', () => {
  it('navigates every known route without touching the IPFS path or gateway query', async () => {
    const path = window.location.pathname;
    const query = window.location.search;
    const origin = window.location.origin;
    for (const route of routes.filter((item) => item.kind !== 'notFound')) {
      navigate(route);
      await waitFor(() => expect(window.location.hash).toBe(formatRoute(route)));
      expect(window.location.pathname).toBe(path);
      expect(window.location.search).toBe(query);
      expect(window.location.origin).toBe(origin);
    }
  });

  it('rejects external notFound targets without changing location', () => {
    expect(() => navigate({ kind: 'notFound', hash: 'https://other.invalid' })).toThrow(TypeError);
    expect(window.location.hash).toBe('#/');
    navigate({ kind: 'notFound', hash: '#/unavailable' });
    expect(window.location.hash).toBe('#/unavailable');
  });

  it('subscribes to navigate, direct hash changes, and native history traversal', async () => {
    function CurrentRoute() { return <output>{JSON.stringify(useRoute())}</output>; }
    render(<StrictMode><CurrentRoute /></StrictMode>);
    expect(screen.getByRole('status').textContent).toBe(JSON.stringify({ kind: 'explorer', query: {} }));
    act(() => navigate({ kind: 'staking' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(JSON.stringify({ kind: 'staking' })));
    act(() => { window.location.hash = `#/commit/${commitHash}`; });
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(JSON.stringify({ kind: 'commit', commitHash })));
    act(() => window.history.back());
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(JSON.stringify({ kind: 'staking' })));
    act(() => window.history.forward());
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(JSON.stringify({ kind: 'commit', commitHash })));
  });

  it('keeps snapshots stable and removes all StrictMode subscriptions', () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    const { result, rerender, unmount } = renderHook(useRoute, { wrapper: StrictMode });
    const snapshot = result.current;
    rerender();
    expect(result.current).toBe(snapshot);
    unmount();
    const subscriptions = add.mock.calls.filter(([event]) => event === 'hashchange');
    const removals = remove.mock.calls.filter(([event]) => event === 'hashchange');
    expect(subscriptions.length).toBeGreaterThan(0);
    expect(removals).toEqual(subscriptions);
  });
});
