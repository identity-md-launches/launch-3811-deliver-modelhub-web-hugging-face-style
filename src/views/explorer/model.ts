import type { RepoRow } from '../../data';
import { MODEL_RELATIONS, type ExplorerQuery, type ModelRelation } from '../../ui';

/** Repositories requested per registry page (the registry allows at most 100). */
export const EXPLORER_PAGE_SIZE = 24;

const BYTES32 = /^0x[0-9a-fA-F]{64}$/;

/** True for a 0x-prefixed 32-byte hexadecimal identifier (repoId or commitHash). */
export function isBytes32(value: string): value is `0x${string}` {
  return BYTES32.test(value);
}

/** Registry enum ordinal to its name; future ordinals are 'unknown'. */
export function relationOf(row: RepoRow): ModelRelation | 'unknown' {
  const value = Number(row.repo.relation);
  return MODEL_RELATIONS[value] ?? 'unknown';
}

/** Facts read from a verified manifest. Null when the manifest is absent or failed verification. */
export interface ManifestFacts {
  formats: string[];
  quantizations: string[];
  minVramGb: number | null;
}

export function factsOf(row: RepoRow): ManifestFacts | null {
  if (!row.manifest || !row.manifest.ok) return null;
  const { builds, hardware } = row.manifest.manifest;
  const unique = (values: (string | undefined)[]) =>
    Array.from(new Set(values.filter((v): v is string => typeof v === 'string' && v !== '')));
  return {
    formats: unique(builds.map(b => b.format)),
    quantizations: unique(builds.map(b => b.quantization)),
    minVramGb: hardware.minVramGb,
  };
}

/** Manifest-based filters cannot be evaluated without a verified manifest. */
export function hasManifestFilter(query: ExplorerQuery): boolean {
  return query.format !== undefined || query.quant !== undefined || query.vram !== undefined;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * Apply the explorer filters. Format and quantization must be satisfied by the
 * same build. A minVramGb that is null or not above `vram` is kept. Rows without
 * a verified manifest never match a manifest-based filter.
 */
export function matches(row: RepoRow, query: ExplorerQuery): boolean {
  if (query.relation !== undefined && relationOf(row) !== query.relation) return false;
  if (!hasManifestFilter(query)) return true;
  if (!row.manifest || !row.manifest.ok) return false;
  const { builds, hardware } = row.manifest.manifest;
  if (query.vram !== undefined && hardware.minVramGb !== null && hardware.minVramGb > query.vram) return false;
  if (query.format !== undefined || query.quant !== undefined) {
    return builds.some(build =>
      (query.format === undefined || same(build.format, query.format))
      && (query.quant === undefined || (build.quantization !== undefined && same(build.quantization, query.quant))));
  }
  return true;
}

/** Distinct format and quantization values seen in verified manifests, for suggestions. */
export function suggestions(rows: readonly RepoRow[]) {
  const formats = new Set<string>();
  const quantizations = new Set<string>();
  for (const row of rows) {
    const facts = factsOf(row);
    facts?.formats.forEach(v => formats.add(v));
    facts?.quantizations.forEach(v => quantizations.add(v));
  }
  return { formats: [...formats].sort(), quantizations: [...quantizations].sort() };
}
