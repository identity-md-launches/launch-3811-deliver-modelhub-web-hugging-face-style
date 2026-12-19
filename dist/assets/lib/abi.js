// Minimal Solidity ABI codec for the view functions this site calls.
// Supports uintN/intN, address, bool, bytesN, string, bytes, T[] and tuples (static or dynamic).
import { bytesToHex, concatBytes, fromUtf8, hexToBytes, utf8 } from './bytes.js';
import { keccak256 } from './keccak.js';

                                                                                                         
                                                                                                                                 

export function canonicalType(p          )         {
  if (p.type.startsWith('tuple')) return `(${(p.components ?? []).map(canonicalType).join(',')})${p.type.slice(5)}`;
  return p.type;
}
export function signature(fn             )         {
  return `${fn.name}(${fn.inputs.map(canonicalType).join(',')})`;
}
export function selector(fn             )         {
  return bytesToHex(keccak256(utf8(signature(fn))).slice(0, 4));
}

function arrayInner(p          )                  {
  const m = /^(.*)\[(\d*)\]$/.exec(p.type);
  if (!m) return null;
  return { ...p, type: m[1] };
}
function isDynamic(p          )          {
  if (p.type === 'string' || p.type === 'bytes') return true;
  const m = /^(.*)\[(\d*)\]$/.exec(p.type);
  if (m) return m[2] === '' || isDynamic({ ...p, type: m[1] });
  if (p.type === 'tuple') return (p.components ?? []).some(isDynamic);
  return false;
}
function headSize(p          )         {
  if (isDynamic(p)) return 32;
  const m = /^(.*)\[(\d+)\]$/.exec(p.type);
  if (m) return Number(m[2]) * headSize({ ...p, type: m[1] });
  if (p.type === 'tuple') return (p.components ?? []).reduce((n, c) => n + headSize(c), 0);
  return 32;
}
const word = (n        )             => {
  const out = new Uint8Array(32);
  let v = n < 0n ? (1n << 256n) + n : n;
  for (let i = 31; i >= 0; i--) { out[i] = Number(v & 0xffn); v >>= 8n; }
  return out;
};
const padRight = (b            )             => {
  const out = new Uint8Array(Math.ceil(b.length / 32) * 32);
  out.set(b);
  return out;
};

export function encodeValue(p          , v         )             {
  const t = p.type;
  const inner = arrayInner(p);
  if (inner) {
    const arr = v             ;
    const fixed = /\[\d+\]$/.test(t);
    const body = encodeTuple(arr.map(() => inner), arr);
    return fixed ? body : concatBytes(word(BigInt(arr.length)), body);
  }
  if (t === 'tuple') {
    const comps = p.components ?? [];
    const vals = Array.isArray(v) ? v : comps.map((c) => (v                           )[c.name ?? '']);
    return encodeTuple(comps, vals);
  }
  if (t === 'string' || t === 'bytes') {
    const b = t === 'string' ? utf8(String(v)) : hexToBytes(String(v));
    return concatBytes(word(BigInt(b.length)), padRight(b));
  }
  if (t === 'address') {
    const b = hexToBytes(String(v));
    if (b.length !== 20) throw new Error('address must be 20 bytes');
    return word(BigInt(bytesToHex(b)));
  }
  if (t === 'bool') return word(v ? 1n : 0n);
  if (/^u?int\d*$/.test(t)) return word(BigInt(v          ));
  const fb = /^bytes(\d+)$/.exec(t);
  if (fb) {
    const b = hexToBytes(String(v));
    if (b.length !== Number(fb[1])) throw new Error(`${t} needs ${fb[1]} bytes`);
    return padRight(b);
  }
  throw new Error(`unsupported type ${t}`);
}
export function encodeTuple(params            , values           )             {
  if (params.length !== values.length) throw new Error('argument count mismatch');
  const heads               = [];
  const tails               = [];
  let tailOffset = params.reduce((n, p) => n + headSize(p), 0);
  params.forEach((p, i) => {
    const enc = encodeValue(p, values[i]);
    if (isDynamic(p)) {
      heads.push(word(BigInt(tailOffset)));
      tails.push(enc);
      tailOffset += enc.length;
    } else heads.push(enc);
  });
  return concatBytes(...heads, ...tails);
}
export function encodeCall(fn             , args           )         {
  return selector(fn) + bytesToHex(encodeTuple(fn.inputs, args)).slice(2);
}

function readWord(d            , off        )         {
  if (off + 32 > d.length) throw new Error('ABI data too short');
  let v = 0n;
  for (let i = 0; i < 32; i++) v = (v << 8n) | BigInt(d[off + i]);
  return v;
}
function safeNum(v        , d            )         {
  if (v > BigInt(d.length)) throw new Error('ABI offset out of range');
  return Number(v);
}
export function decodeValue(p          , d            , base        , off        )          {
  const t = p.type;
  const inner = arrayInner(p);
  if (inner) {
    const fixed = /\[(\d+)\]$/.exec(t);
    let start        , len        ;
    if (fixed) { len = Number(fixed[1]); start = isDynamic(p) ? base + safeNum(readWord(d, off), d) : off; }
    else { const at = base + safeNum(readWord(d, off), d); len = safeNum(readWord(d, at), d); start = at + 32; }
    if (len > 10000) throw new Error('ABI array too long');
    return decodeTuple(new Array(len).fill(inner), d, start);
  }
  if (t === 'tuple') {
    const comps = p.components ?? [];
    const start = isDynamic(p) ? base + safeNum(readWord(d, off), d) : off;
    const vals = decodeTuple(comps, d, start);
    const obj                          = {};
    comps.forEach((c, i) => { obj[c.name || String(i)] = vals[i]; });
    return obj;
  }
  if (t === 'string' || t === 'bytes') {
    const at = base + safeNum(readWord(d, off), d);
    const len = safeNum(readWord(d, at), d);
    if (at + 32 + len > d.length) throw new Error('ABI data too short');
    const b = d.slice(at + 32, at + 32 + len);
    return t === 'string' ? fromUtf8(b) : bytesToHex(b);
  }
  const w = readWord(d, off);
  if (t === 'address') return '0x' + w.toString(16).padStart(40, '0');
  if (t === 'bool') return w !== 0n;
  const ui = /^uint(\d*)$/.exec(t);
  if (ui) return w;
  const si = /^int(\d*)$/.exec(t);
  if (si) {
    const bits = BigInt(si[1] || 256);
    const v = w & ((1n << bits) - 1n);
    return v >= 1n << (bits - 1n) ? v - (1n << bits) : v;
  }
  const fb = /^bytes(\d+)$/.exec(t);
  if (fb) return bytesToHex(d.slice(off, off + Number(fb[1])));
  throw new Error(`unsupported type ${t}`);
}
export function decodeTuple(params            , d            , base        )            {
  const out            = [];
  let off = base;
  for (const p of params) { out.push(decodeValue(p, d, base, off)); off += headSize(p); }
  return out;
}
export function decodeResult(fn             , hex        )          {
  const d = hexToBytes(hex);
  const vals = decodeTuple(fn.outputs, d, 0);
  return fn.outputs.length === 1 ? vals[0] : vals;
}


//# sourceURL=lib/abi.ts