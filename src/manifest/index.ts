/**
 * modelhub.manifest/1 types, validator and immutable-identifier checks.
 * @packageDocumentation
 */
export {
  MANIFEST_SCHEMA,
  KNOWN_SOURCE_TYPES,
  type KnownSourceType,
  type Manifest,
  type ManifestBuild,
  type ManifestShard,
  type ManifestSource,
  type ManifestBittorrent,
  type ManifestLink,
  type ManifestHardware,
  type ManifestReadme,
} from './types';
export {
  MAX_MANIFEST_BYTES,
  MANIFEST_LIMITS,
  ManifestError,
  isKnownSourceType,
  validateManifest,
  validateRelativePath,
  parseManifestBytes,
  readmeText,
  sha256HexOfText,
} from './validate';
export { parseImmutableId, isImmutableId, type ImmutableId, type ImmutableIdKind } from './cid';
