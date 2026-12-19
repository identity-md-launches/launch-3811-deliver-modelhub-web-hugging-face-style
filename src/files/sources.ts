import { CID } from 'multiformats/cid';
import { magnetV1, magnetV2 } from './magnet';
import { isInfoHashV1, isInfoHashV2, safeHref } from './safety';
import type { FileSource, GatewayConfig } from './types';

/** Source types modelhub.manifest/1 defines. */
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

/** A source resolved for display. */
export interface DescribedSource {
  /** The source's type as written in the manifest. */
  readonly type: string;
  /** Human label, `'unverified mirror'` for unknown types. */
  readonly label: string;
  /** The ref as text to display or copy. */
  readonly text: string;
  /** A safe https: or magnet: link, or null. */
  readonly href: string | null;
  /** True when the type is not one modelhub.manifest/1 defines. */
  readonly unverifiedMirror: boolean;
}

const LABELS: Record<KnownSourceType, string> = {
  'bittorrent-v1': 'BitTorrent v1',
  'bittorrent-v2': 'BitTorrent v2',
  ipfs: 'IPFS',
  arweave: 'Arweave',
  filecoin: 'Filecoin',
  sia: 'Sia',
  swarm: 'Swarm',
  walrus: 'Walrus',
  https: 'HTTPS',
};

const ARWEAVE_ID = /^[A-Za-z0-9_-]{43}$/;
const PATH_SEGMENT = /^[A-Za-z0-9._~!$&'()*+,;=:@%-]+$/;

function isKnown(type: string): type is KnownSourceType {
  return (KNOWN_SOURCE_TYPES as readonly string[]).includes(type);
}

function gatewayBase(url: string): string | null {
  const safe = safeHref(url);
  if (!safe || safe.startsWith('magnet:')) return null;
  const parsed = new URL(safe);
  if (parsed.search || parsed.hash) return null;
  return safe.endsWith('/') ? safe : `${safe}/`;
}

/** Splits `id[/path...]` and checks every path segment; null when unsafe. */
function splitIdPath(ref: string): { id: string; path: string } | null {
  const [id, ...segments] = ref.split('/');
  if (!id) return null;
  for (const s of segments) {
    if (!s || !PATH_SEGMENT.test(s)) return null;
    let decoded: string;
    try {
      decoded = decodeURIComponent(s);
    } catch {
      return null;
    }
    if (decoded === '.' || decoded === '..' || /[/\\\u0000-\u001f]/.test(decoded)) return null;
  }
  return { id, path: segments.length ? `/${segments.join('/')}` : '' };
}

/** True when `value` parses as a CID (v0 or v1). */
export function isIpfsCid(value: string): boolean {
  try {
    CID.parse(value);
    return true;
  } catch {
    // CIDv1 in base32 is case-insensitive; CID.parse only accepts lower case.
    if (/^B[A-Z2-7]+$/.test(value)) {
      try {
        CID.parse(value.toLowerCase());
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }
}

/** True for a 43-character base64url Arweave transaction id. */
export function isArweaveId(value: string): boolean {
  return ARWEAVE_ID.test(value);
}

/** Joins gateway, id and path, and checks the result still lies under `<gateway><id>`. */
function joinUnder(base: string, id: string, path: string): string | null {
  const href = safeHref(`${base}${id}${path}`);
  if (!href) return null;
  const prefix = `${base}${id}`;
  return href === prefix || href.startsWith(`${prefix}/`) ? href : null;
}

function ipfsHref(ref: string, gateway: string): string | null {
  const base = gatewayBase(gateway);
  if (!base) return null;
  const body = ref.startsWith('ipfs://') ? ref.slice(7) : ref.startsWith('/ipfs/') ? ref.slice(6) : ref;
  const parts = splitIdPath(body);
  if (!parts || !isIpfsCid(parts.id)) return null;
  return joinUnder(base, parts.id, parts.path);
}

function arweaveHref(ref: string, gateway: string): string | null {
  const base = gatewayBase(gateway);
  if (!base) return null;
  const body = ref.startsWith('ar://') ? ref.slice(5) : ref;
  const parts = splitIdPath(body);
  if (!parts || !isArweaveId(parts.id)) return null;
  return joinUnder(base, parts.id, parts.path);
}

function httpsHref(ref: string): string | null {
  if (!/^https:\/\//i.test(ref)) return null;
  return safeHref(ref);
}

/** Reads the `xt` values and `dn` of a magnet URI; null when it is not one. */
function parseMagnet(ref: string): { xts: string[]; dn: string | undefined } | null {
  if (!/^magnet:\?/i.test(ref)) return null;
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(ref.slice(ref.indexOf('?') + 1));
  } catch {
    return null;
  }
  return { xts: params.getAll('xt'), dn: params.get('dn') ?? undefined };
}

function bittorrentHref(ref: string, version: 'v1' | 'v2'): string | null {
  const trimmed = ref.trim();
  if (version === 'v1' && isInfoHashV1(trimmed)) return magnetV1(trimmed);
  if (version === 'v2') {
    if (isInfoHashV2(trimmed)) return magnetV2(trimmed);
    if (/^1220[0-9a-fA-F]{64}$/.test(trimmed)) return magnetV2(trimmed.slice(4));
  }
  const magnet = parseMagnet(trimmed);
  if (!magnet) return null;
  for (const xt of magnet.xts) {
    const lower = xt.toLowerCase();
    if (version === 'v1' && lower.startsWith('urn:btih:')) {
      const uri = magnetV1(xt.slice(9), magnet.dn);
      if (uri) return uri;
    }
    if (version === 'v2' && lower.startsWith('urn:btmh:1220')) {
      const uri = magnetV2(xt.slice(13), magnet.dn);
      if (uri) return uri;
    }
  }
  return null;
}

/**
 * Resolves a shard source for display. ipfs and arweave refs link through the
 * configured gateway when the ref is a well-formed CID / Arweave id (optionally
 * `ipfs://` / `ar://` prefixed, with a sub-path); https links only when the ref
 * parses as an https URL; bittorrent-v1/v2 link a canonical magnet URI rebuilt
 * from an info hash or magnet URI; filecoin, sia, swarm and walrus are text only;
 * any other type is an unverified mirror with no link. Every href is https: or
 * magnet: and never javascript:, data:, blob: or http:.
 */
export function describeSource(source: FileSource, gateways: GatewayConfig): DescribedSource {
  const type = typeof source.type === 'string' ? source.type : String(source.type);
  const text = typeof source.ref === 'string' ? source.ref : '';
  if (!isKnown(type)) {
    return { type, label: 'unverified mirror', text, href: null, unverifiedMirror: true };
  }
  let href: string | null = null;
  switch (type) {
    case 'ipfs':
      href = ipfsHref(text.trim(), gateways.ipfsGatewayUrl);
      break;
    case 'arweave':
      href = arweaveHref(text.trim(), gateways.arweaveGatewayUrl);
      break;
    case 'https':
      href = httpsHref(text.trim());
      break;
    case 'bittorrent-v1':
      href = bittorrentHref(text, 'v1');
      break;
    case 'bittorrent-v2':
      href = bittorrentHref(text, 'v2');
      break;
    default:
      href = null;
  }
  return { type, label: LABELS[type], text, href: safeHref(href), unverifiedMirror: false };
}
