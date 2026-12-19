/** One download source of a shard, as written by modelhub-cli (`{type, ref}`). */
export interface FileSource {
  readonly type: string;
  readonly ref: string;
}

/** One shard of a build: a single file inside the model directory. */
export interface FileShard {
  readonly index: number;
  readonly path: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly sources: readonly FileSource[];
}

/** Optional BitTorrent identity of a whole build. */
export interface BuildBittorrent {
  /** BitTorrent v1 info hash: 40 hex characters. */
  readonly infoHash?: string;
  /** BitTorrent v2 info hash: 64 hex characters (SHA-256). */
  readonly infoHashV2?: string;
}

/** One build of a manifest (a format/quantization variant of the weights). */
export interface FileBuild {
  readonly id: string;
  readonly format: string;
  readonly quantization?: string;
  readonly bittorrent?: BuildBittorrent;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly shards: readonly FileShard[];
}

/** Gateways used to turn content-addressed refs into links. */
export interface GatewayConfig {
  readonly ipfsGatewayUrl: string;
  readonly arweaveGatewayUrl: string;
}
