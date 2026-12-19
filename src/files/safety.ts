const HEX40 = /^[0-9a-fA-F]{40}$/;
const HEX64 = /^[0-9a-fA-F]{64}$/;

/** True for a 40-hex BitTorrent v1 info hash. */
export function isInfoHashV1(value: unknown): boolean {
  return typeof value === 'string' && HEX40.test(value);
}

/** True for a 64-hex BitTorrent v2 info hash. */
export function isInfoHashV2(value: unknown): boolean {
  return typeof value === 'string' && HEX64.test(value);
}

/**
 * Returns `href` only when it is an `https:` URL without credentials or a
 * `magnet:?` URI; every other scheme (javascript:, data:, blob:, http:, ...) gives null.
 */
export function safeHref(href: string | null): string | null {
  if (href === null) return null;
  if (/[\u0000-\u0020\u007f]/.test(href)) return null;
  if (href.startsWith('magnet:?')) return href;
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname) return null;
  return url.toString();
}
