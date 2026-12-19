/** Schema identifier written by modelhub-cli. */
export const MANIFEST_SCHEMA = 'modelhub.manifest/1' as const;

/** Source types modelhub-cli knows. Others are kept as unverified mirrors. */
export const KNOWN_SOURCE_TYPES = [
  'bittorrent-v1',
  'bittorrent-v2',
  'ipfs',
  'arweave',
  'filecoin',
  'sia',
  'swarm',
  'walrus',
  'https',
] as const;

/** One of {@link KNOWN_SOURCE_TYPES}. */
export type KnownSourceType = (typeof KNOWN_SOURCE_TYPES)[number];

/** A shard mirror. `type` matches `[a-z0-9][a-z0-9-]{0,31}`; unknown types are allowed. */
export interface ManifestSource {
  readonly type: string;
  readonly ref: string;
}

/** One file of a build, in index order. */
export interface ManifestShard {
  readonly index: number;
  readonly path: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly sources: readonly ManifestSource[];
}

/** BitTorrent info hashes (at least one present). */
export interface ManifestBittorrent {
  readonly infoHash?: string;
  readonly infoHashV2?: string;
}

/** One downloadable build (format/quantization variant). */
export interface ManifestBuild {
  readonly id: string;
  readonly format: string;
  readonly quantization?: string;
  readonly bittorrent?: ManifestBittorrent;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly shards: readonly ManifestShard[];
}

/** A `{rel, href}` link. */
export interface ManifestLink {
  readonly rel: string;
  readonly href: string;
}

/** Hardware hints. */
export interface ManifestHardware {
  readonly minRamGb: number | null;
  readonly minVramGb: number | null;
  readonly accelerators: readonly string[];
  readonly notes: string;
}

/** README reference; `content` is added by `modelhub pin` to the pinned bundle. */
export interface ManifestReadme {
  readonly uri: string;
  readonly sha256: string;
  readonly content?: string;
}

/** A validated `modelhub.manifest/1` document. */
export interface Manifest {
  readonly schema: typeof MANIFEST_SCHEMA;
  readonly name: string;
  readonly license: string;
  readonly links: readonly ManifestLink[];
  readonly hardware: ManifestHardware;
  readonly readme?: ManifestReadme;
  /** Commit hashes claimed as merge parents. Unverified claims. */
  readonly mergeParents?: readonly string[];
  readonly builds: readonly ManifestBuild[];
}
