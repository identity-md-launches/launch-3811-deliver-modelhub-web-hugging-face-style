// Byte helpers shared by the ABI codec, hashing and content verification.
export function hexToBytes(hex        )             {
  const h = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (h.length % 2 !== 0 || /[^0-9a-fA-F]/.test(h)) throw new Error('invalid hex');
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}
export function bytesToHex(b            )         {
  let s = '0x';
  for (const x of b) s += x.toString(16).padStart(2, '0');
  return s;
}
export function concatBytes(...parts              )             {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
export function equalBytes(a            , b            )          {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}
export const utf8 = (s        )             => new TextEncoder().encode(s);
export const fromUtf8 = (b            )         => new TextDecoder('utf-8', { fatal: true }).decode(b);
const B64U = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
export function b64urlDecode(s        )             {
  const clean = s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const out           = [];
  let buf = 0, bits = 0;
  for (const c of clean) {
    const v = B64U.indexOf(c);
    if (v < 0) throw new Error('invalid base64url');
    buf = (buf << 6) | v; bits += 6;
    if (bits >= 8) { bits -= 8; out.push((buf >> bits) & 0xff); }
  }
  return new Uint8Array(out);
}
export function b64urlEncode(b            )         {
  let s = '', buf = 0, bits = 0;
  for (const x of b) {
    buf = (buf << 8) | x; bits += 8;
    while (bits >= 6) { bits -= 6; s += B64U[(buf >> bits) & 63]; }
    buf &= 0xff;
  }
  if (bits > 0) s += B64U[(buf << (6 - bits)) & 63];
  return s;
}
export function formatBytes(n                 )         {
  const v = Number(n);
  if (!Number.isFinite(v)) return String(n);
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let x = v, i = 0;
  while (x >= 1000 && i < units.length - 1) { x /= 1000; i++; }
  return `${i === 0 ? x : x.toFixed(x < 10 ? 2 : 1)} ${units[i]}`;
}


//# sourceURL=lib/bytes.ts