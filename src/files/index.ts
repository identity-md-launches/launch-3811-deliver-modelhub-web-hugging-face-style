/**
 * Helpers for the Files view of modelhub-web: magnet links, source links,
 * byte formatting, streaming in-browser SHA-256 checks, the CLI verify
 * command and clipboard copy. Types are structural so any manifest module
 * whose builds match them can be passed in.
 *
 * @packageDocumentation
 */
export type { FileBuild, FileShard, FileSource, BuildBittorrent, GatewayConfig } from './types';
export type { MagnetLink } from './magnet';
export { magnetLinks, magnetV1, magnetV2 } from './magnet';
export type { DescribedSource, KnownSourceType } from './sources';
export { describeSource, isIpfsCid, isArweaveId, KNOWN_SOURCE_TYPES } from './sources';
export { safeHref, isInfoHashV1, isInfoHashV2 } from './safety';
export { formatBytes } from './format';
export type { HashableBlob, HashFileOptions, HashFileResult } from './hash';
export { MAX_BROWSER_HASH_BYTES, canHashInBrowser, hashFile } from './hash';
export { verifyCommand, shellQuote } from './command';
export { copyText } from './clipboard';
