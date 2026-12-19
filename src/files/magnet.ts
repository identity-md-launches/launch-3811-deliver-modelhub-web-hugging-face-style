import { isInfoHashV1, isInfoHashV2 } from './safety';
import type { FileBuild } from './types';

/** A magnet link derived from a build's BitTorrent info hash. */
export interface MagnetLink {
  readonly version: 'v1' | 'v2';
  /** Lower-case hex info hash. */
  readonly infoHash: string;
  readonly uri: string;
}

function withName(xt: string, displayName: string | undefined): string {
  const dn = displayName ? `&dn=${encodeURIComponent(displayName)}` : '';
  return `magnet:?xt=${xt}${dn}`;
}

/** `magnet:?xt=urn:btih:<40 hex>` for a v1 info hash, or null when malformed. */
export function magnetV1(infoHash: unknown, displayName?: string): string | null {
  if (typeof infoHash !== 'string' || !isInfoHashV1(infoHash)) return null;
  return withName(`urn:btih:${infoHash.toLowerCase()}`, displayName);
}

/** `magnet:?xt=urn:btmh:1220<64 hex>` for a v2 info hash, or null when malformed. */
export function magnetV2(infoHashV2: unknown, displayName?: string): string | null {
  if (typeof infoHashV2 !== 'string' || !isInfoHashV2(infoHashV2)) return null;
  return withName(`urn:btmh:1220${infoHashV2.toLowerCase()}`, displayName);
}

/**
 * Magnet links for a build: one from `bittorrent.infoHash` (v1) and one from
 * `bittorrent.infoHashV2` (v2), each with a URI-encoded `dn`. An absent or
 * malformed hash yields no link.
 */
export function magnetLinks(build: Pick<FileBuild, 'bittorrent'>, displayName: string): MagnetLink[] {
  const links: MagnetLink[] = [];
  const v1 = build.bittorrent?.infoHash;
  const v1Uri = magnetV1(v1, displayName);
  if (v1Uri && typeof v1 === 'string') links.push({ version: 'v1', infoHash: v1.toLowerCase(), uri: v1Uri });
  const v2 = build.bittorrent?.infoHashV2;
  const v2Uri = magnetV2(v2, displayName);
  if (v2Uri && typeof v2 === 'string') links.push({ version: 'v2', infoHash: v2.toLowerCase(), uri: v2Uri });
  return links;
}
