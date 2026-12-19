const UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB', 'EiB'] as const;

/**
 * Formats a byte count with binary (IEC) units, e.g. `1536` → `"1.5 KiB"`.
 * Values under 1 KiB print exactly (`"512 B"`). Negative, non-integer-safe
 * or non-finite input gives `"unknown size"`.
 */
export function formatBytes(n: number | bigint): string {
  const value = typeof n === 'bigint' ? Number(n) : n;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 'unknown size';
  if (value < 1024) return `${Math.floor(value)} B`;
  let unit = 0;
  let scaled = value;
  while (scaled >= 1024 && unit < UNITS.length - 1) {
    scaled /= 1024;
    unit += 1;
  }
  const digits = scaled < 10 ? 2 : scaled < 100 ? 1 : 0;
  return `${Number(scaled.toFixed(digits))} ${UNITS[unit]}`;
}
