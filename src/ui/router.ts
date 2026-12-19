import { useMemo, useSyncExternalStore } from 'react';
import { MODEL_RELATIONS } from './types';
import type { Bytes32, ModelRelation } from './types';

/** Explorer filters. `vram` is finite and nonnegative, in manifest minVramGb units. */
export interface ExplorerQuery {
  readonly q?: string;
  readonly relation?: ModelRelation;
  readonly format?: string;
  readonly quant?: string;
  readonly vram?: number;
}

/** Model subviews; the card occupies the bare model route. */
export type ModelTab = 'card' | 'files' | 'reputation';

/** All application routes. Unknown/malformed hashes retain their original text. */
export type Route =
  | { readonly kind: 'explorer'; readonly query: ExplorerQuery }
  | { readonly kind: 'model'; readonly repoId: Bytes32; readonly tab: ModelTab; readonly commit?: Bytes32 }
  | { readonly kind: 'commit'; readonly commitHash: Bytes32 }
  | { readonly kind: 'staking' }
  | { readonly kind: 'settings' }
  | { readonly kind: 'notFound'; readonly hash: string };

const bytes32 = /^0x[0-9a-fA-F]{64}$/;
const controlCharacters = /[\u0000-\u001f\u007f-\u009f]/u;
const explorerKeys = new Set(['q', 'relation', 'format', 'quant', 'vram']);

function isBytes32(value: string): value is Bytes32 {
  return bytes32.test(value);
}

function readQuery(raw: string, allowed: ReadonlySet<string>): URLSearchParams | undefined {
  // URLSearchParams silently repairs malformed escapes; routes must not do that.
  try {
    if (controlCharacters.test(decodeURIComponent(raw.replace(/\+/g, ' ')))) return undefined;
  } catch {
    return undefined;
  }
  const query = new URLSearchParams(raw);
  const seen = new Set<string>();
  for (const [key] of query) {
    if (!allowed.has(key) || seen.has(key)) return undefined;
    seen.add(key);
  }
  return query;
}

/**
 * Parse only a location hash, without consulting the origin, path, or network.
 * An empty hash is the explorer. IDs retain their hex case. Unknown paths,
 * query keys, duplicate keys, invalid escapes, controls, and invalid filters
 * return `notFound` instead of throwing. Empty string filters are omitted.
 */
export function parseHash(hash: string): Route {
  const notFound: Route = { kind: 'notFound', hash };
  if (hash === '') return { kind: 'explorer', query: {} };
  if (!hash.startsWith('#/') || hash.slice(1).includes('#') || controlCharacters.test(hash)) return notFound;

  const question = hash.indexOf('?');
  const path = question < 0 ? hash.slice(1) : hash.slice(1, question);
  const rawQuery = question < 0 ? '' : hash.slice(question + 1);

  if (path === '/') {
    const params = readQuery(rawQuery, explorerKeys);
    if (!params) return notFound;
    const query: { q?: string; relation?: ModelRelation; format?: string; quant?: string; vram?: number } = {};
    for (const key of ['q', 'format', 'quant'] as const) {
      const value = params.get(key);
      if (value) query[key] = value;
    }
    const relation = params.get('relation');
    if (relation) {
      if (!MODEL_RELATIONS.some((candidate) => candidate === relation)) return notFound;
      query.relation = relation as ModelRelation;
    }
    const vram = params.get('vram');
    if (vram !== null && vram !== '') {
      // Decimal only: no exponent, sign, Infinity, hexadecimal, or whitespace.
      if (!/^\d+(?:\.\d+)?$/.test(vram) || !Number.isFinite(Number(vram))) return notFound;
      query.vram = Number(vram);
    }
    return { kind: 'explorer', query };
  }

  const model = /^\/model\/(0x[0-9a-fA-F]{64})(?:\/(files|reputation))?$/.exec(path);
  if (model) {
    const params = readQuery(rawQuery, new Set(['commit']));
    if (!params) return notFound;
    const commit = params.get('commit');
    if (commit !== null && !isBytes32(commit)) return notFound;
    return {
      kind: 'model',
      repoId: model[1] as Bytes32,
      tab: (model[2] ?? 'card') as ModelTab,
      ...(commit === null ? {} : { commit }),
    };
  }

  if (rawQuery) return notFound;
  const commit = /^\/commit\/(0x[0-9a-fA-F]{64})$/.exec(path);
  if (commit) return { kind: 'commit', commitHash: commit[1] as Bytes32 };
  if (path === '/staking') return { kind: 'staking' };
  if (path === '/settings') return { kind: 'settings' };
  return notFound;
}

function requireId(value: string): void {
  if (!isBytes32(value)) throw new TypeError('Route IDs must be 0x followed by 64 hexadecimal characters.');
}

/**
 * Produce a gateway-independent hash with query values safely encoded.
 * Invalid programmatically supplied routes throw TypeError. Empty filters are
 * omitted; `notFound` formats to its original hash (navigate validates it).
 */
export function formatRoute(route: Route): string {
  switch (route.kind) {
    case 'explorer': {
      const params = new URLSearchParams();
      for (const key of ['q', 'relation', 'format', 'quant', 'vram'] as const) {
        const value = route.query[key];
        if (value !== undefined && value !== '') params.set(key, String(value));
      }
      // Expand exponential notation so every finite nonnegative vram round-trips.
      if (route.query.vram !== undefined) {
        const value = route.query.vram;
        if (!Number.isFinite(value) || value < 0) throw new TypeError('vram must be finite and nonnegative.');
        params.set('vram', value.toLocaleString('en-US', { useGrouping: false, maximumSignificantDigits: 21 }));
      }
      const hash = `#/${params.size ? `?${params}` : ''}`;
      if (parseHash(hash).kind !== 'explorer') throw new TypeError('Invalid explorer query.');
      return hash;
    }
    case 'model': {
      requireId(route.repoId);
      if (!['card', 'files', 'reputation'].includes(route.tab)) throw new TypeError('Invalid model tab.');
      if (route.commit !== undefined) requireId(route.commit);
      return `#/model/${route.repoId}${route.tab === 'card' ? '' : `/${route.tab}`}${route.commit === undefined ? '' : `?commit=${route.commit}`}`;
    }
    case 'commit':
      requireId(route.commitHash);
      return `#/commit/${route.commitHash}`;
    case 'staking':
      return '#/staking';
    case 'settings':
      return '#/settings';
    case 'notFound':
      return route.hash;
  }
}

/**
 * Navigate by setting location.hash only, preserving the gateway path and
 * browser Back/Forward history. Non-hash notFound values cannot be navigated.
 * Requires a browser; invalid routes throw before changing the location.
 */
export function navigate(route: Route): void {
  const hash = formatRoute(route);
  if (hash !== '' && !hash.startsWith('#')) throw new TypeError('Navigation requires a hash.');
  window.location.hash = hash;
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

/**
 * React subscription to hash changes, including native anchors and history
 * navigation. Cleans up on unmount; server rendering starts at the explorer.
 */
export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash, () => '');
  return useMemo(() => parseHash(hash), [hash]);
}
