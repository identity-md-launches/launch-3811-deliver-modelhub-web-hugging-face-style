// Immutable content identifiers: IPFS CIDv0/CIDv1 (sha2-256, raw or dag-pb) and Arweave transaction IDs.
import { b64urlDecode, concatBytes, equalBytes } from './bytes.js';

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function base58Decode(s        )             {
  let n = 0n;
  for (const c of s) {
    const v = B58.indexOf(c);
    if (v < 0) throw new Error('invalid base58');
    n = n * 58n + BigInt(v);
  }
  const bytes           = [];
  while (n > 0n) { bytes.unshift(Number(n & 0xffn)); n >>= 8n; }
  for (const c of s) { if (c === '1') bytes.unshift(0); else break; }
  return new Uint8Array(bytes);
}
export function base58Encode(b            )         {
  let n = 0n;
  for (const x of b) n = (n << 8n) | BigInt(x);
  let s = '';
  while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; }
  for (const x of b) { if (x === 0) s = '1' + s; else break; }
  return s;
}
const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
export function base32Decode(s        )             {
  const out           = [];
  let buf = 0, bits = 0;
  for (const c of s) {
    const v = B32.indexOf(c);
    if (v < 0) throw new Error('invalid base32');
    buf = (buf << 5) | v; bits += 5;
    if (bits >= 8) { bits -= 8; out.push((buf >> bits) & 0xff); }
    buf &= 0xff;
  }
  return new Uint8Array(out);
}
export function base32Encode(b            )         {
  let s = '', buf = 0, bits = 0;
  for (const x of b) {
    buf = (buf << 8) | x; bits += 8;
    while (bits >= 5) { bits -= 5; s += B32[(buf >> bits) & 31]; }
    buf &= 0xff;
  }
  if (bits > 0) s += B32[(buf << (5 - bits)) & 31];
  return s;
}
export function readVarint(b            , off        )                   {
  let v = 0, shift = 0, i = off;
  for (;;) {
    if (i >= b.length) throw new Error('truncated varint');
    const x = b[i++];
    v += (x & 0x7f) * 2 ** shift;
    if (!(x & 0x80)) break;
    shift += 7;
    if (shift > 49) throw new Error('varint too long');
  }
  return [v, i];
}
export function varint(n        )             {
  const out           = [];
  while (n >= 0x80) { out.push((n & 0x7f) | 0x80); n = Math.floor(n / 128); }
  out.push(n);
  return new Uint8Array(out);
}

export const CODEC_RAW = 0x55;
export const CODEC_DAG_PB = 0x70;
                                                                                                           

export function parseCidBytes(bytes            )      {
  if (bytes.length === 34 && bytes[0] === 0x12 && bytes[1] === 0x20) {
    return { version: 0, codec: CODEC_DAG_PB, digest: bytes.slice(2), bytes, text: base58Encode(bytes) };
  }
  let [ver, o] = readVarint(bytes, 0);
  if (ver !== 1) throw new Error('unsupported CID version');
  let codec        , mh        , len        ;
  [codec, o] = readVarint(bytes, o);
  [mh, o] = readVarint(bytes, o);
  [len, o] = readVarint(bytes, o);
  if (mh !== 0x12 || len !== 32) throw new Error('only sha2-256 CIDs are accepted');
  if (codec !== CODEC_RAW && codec !== CODEC_DAG_PB) throw new Error('only raw and dag-pb CIDs are accepted');
  if (bytes.length !== o + 32) throw new Error('bad CID length');
  return { version: 1, codec, digest: bytes.slice(o), bytes, text: 'b' + base32Encode(bytes) };
}
export function parseCid(input        )      {
  const s = input.trim().replace(/^ipfs:\/\//, '').replace(/^\/ipfs\//, '');
  if (/^Qm[1-9A-HJ-NP-Za-km-z]{44}$/.test(s)) return parseCidBytes(base58Decode(s));
  if (/^b[a-z2-7]{20,}$/.test(s)) return parseCidBytes(base32Decode(s.slice(1)));
  if (/^z[1-9A-HJ-NP-Za-km-z]{20,}$/.test(s)) return parseCidBytes(base58Decode(s.slice(1)));
  throw new Error('not an IPFS CID (expected Qm…, b… or z… with sha2-256)');
}
export function isArweaveId(s        )          {
  return /^[A-Za-z0-9_-]{43}$/.test(s.trim().replace(/^ar:\/\//, ''));
}
                                                                                                                  
/** Accepts only immutable references: an IPFS CID (ipfs://, /ipfs/ or bare) or an Arweave ID (ar:// or bare). */
export function parseContentRef(input        )             {
  const s = (input ?? '').trim();
  if (!s) throw new Error('empty content reference');
  if (/^https?:/i.test(s) || /\/ipns\//.test(s) || s.startsWith('ipns://')) throw new Error('mutable URL rejected: only an IPFS CID or Arweave ID is accepted');
  if (s.startsWith('ar://') || isArweaveId(s)) {
    const id = s.replace(/^ar:\/\//, '');
    if (!isArweaveId(id)) throw new Error('invalid Arweave transaction ID');
    return { kind: 'arweave', id, text: id };
  }
  const path = s.replace(/^ipfs:\/\//, '').replace(/^\/ipfs\//, '');
  if (path.includes('/')) throw new Error('CID paths are rejected: reference the file CID directly');
  const cid = parseCid(path);
  return { kind: 'ipfs', cid, text: path };
}

// ---- dag-pb / UnixFS decoding (enough to reassemble files of a few blocks) ----
                                                    
                                                              
function readFields(b            , cb                                                                 )       {
  let o = 0;
  while (o < b.length) {
    let key        ; [key, o] = readVarint(b, o);
    const field = key >> 3, wire = key & 7;
    if (wire === 0) { let v        ; [v, o] = readVarint(b, o); cb(field, wire, v); }
    else if (wire === 2) {
      let len        ; [len, o] = readVarint(b, o);
      if (o + len > b.length) throw new Error('truncated protobuf');
      cb(field, wire, b.subarray(o, o + len)); o += len;
    } else throw new Error('unsupported protobuf wire type');
  }
}
export function decodePbNode(b            )         {
  const node         = { links: [] };
  readFields(b, (f, w, v) => {
    if (f === 1 && w === 2) node.data = v              ;
    if (f === 2 && w === 2) {
      const link         = { cid: new Uint8Array() };
      readFields(v              , (lf, lw, lv) => {
        if (lf === 1 && lw === 2) link.cid = (lv              ).slice();
        if (lf === 3 && lw === 0) link.tsize = lv          ;
      });
      node.links.push(link);
    }
  });
  return node;
}
export function decodeUnixFs(b            )                                                        {
  let type = -1, data             = new Uint8Array(), filesize                    ;
  readFields(b, (f, w, v) => {
    if (f === 1 && w === 0) type = v          ;
    if (f === 2 && w === 2) data = v              ;
    if (f === 3 && w === 0) filesize = v          ;
  });
  return { type, data, filesize };
}

                                                             
                                                                         
/** Fetches a file by CID block-by-block and verifies every block's sha2-256 digest before it is used. */
export async function fetchVerifiedIpfs(root     , getBlock              , hash        , maxBytes        )                      {
  let fetched = 0;
  async function walk(cid     , depth        )                      {
    if (depth > 8) throw new Error('DAG too deep');
    const block = await getBlock(cid);
    fetched += block.length;
    if (fetched > maxBytes + 64 * 1024) throw new Error(`content exceeds ${maxBytes} bytes`);
    const digest = await hash(block);
    if (!equalBytes(digest, cid.digest)) throw new Error(`block hash mismatch for ${cid.text}`);
    if (cid.codec === CODEC_RAW) return block;
    const node = decodePbNode(block);
    const fsNode = node.data ? decodeUnixFs(node.data) : { type: -1, data: new Uint8Array() };
    if (fsNode.type !== 2 && fsNode.type !== 0) throw new Error('CID is not a UnixFS file');
    if (fsNode.filesize !== undefined && fsNode.filesize > maxBytes) throw new Error(`content exceeds ${maxBytes} bytes`);
    const parts               = [fsNode.data];
    for (const l of node.links) parts.push(await walk(parseCidBytes(l.cid), depth + 1));
    return concatBytes(...parts);
  }
  const out = await walk(root, 0);
  if (out.length > maxBytes) throw new Error(`content exceeds ${maxBytes} bytes`);
  return out;
}

// ---- Arweave: transaction signature + data_root verification ----
                                                                                                                                                                                                                                             
                                                                                 
export async function deepHash(item                        , digest        )                      {
  const enc = (s        ) => new TextEncoder().encode(s);
  if (Array.isArray(item)) {
    let acc = await digest('SHA-384', enc('list' + item.length));
    for (const child of item) acc = await digest('SHA-384', concatBytes(acc, await deepHash(child                          , digest)));
    return acc;
  }
  const tag = await digest('SHA-384', enc('blob' + item.length));
  return digest('SHA-384', concatBytes(tag, await digest('SHA-384', item)));
}
const note = (n        )             => {
  const out = new Uint8Array(32);
  let v = BigInt(n);
  for (let i = 31; i >= 0; i--) { out[i] = Number(v & 0xffn); v >>= 8n; }
  return out;
};
export async function arweaveDataRoot(data            , digest        )                      {
  const MAX = 256 * 1024, MIN = 32 * 1024;
  const chunks                                   = [];
  let rest = data, cursor = 0;
  while (rest.length >= MAX) {
    let size = MAX;
    const next = rest.length - MAX;
    if (next > 0 && next < MIN) size = Math.ceil(rest.length / 2);
    chunks.push({ start: cursor, end: cursor + size });
    cursor += size; rest = rest.subarray(size);
  }
  chunks.push({ start: cursor, end: cursor + rest.length });
  const h = (b            ) => digest('SHA-256', b);
  let nodes                                    = [];
  for (const c of chunks) {
    const dataHash = await h(data.subarray(c.start, c.end));
    nodes.push({ id: await h(concatBytes(await h(dataHash), await h(note(c.end)))), max: c.end });
  }
  while (nodes.length > 1) {
    const next                                    = [];
    for (let i = 0; i < nodes.length; i += 2) {
      const l = nodes[i], r = nodes[i + 1];
      if (!r) { next.push(l); continue; }
      next.push({ id: await h(concatBytes(await h(l.id), await h(r.id), await h(note(l.max)))), max: r.max });
    }
    nodes = next;
  }
  return nodes[0].id;
}
                                                                                                              
/** Verifies tx.id = sha256(signature), the RSA-PSS signature over the v2 deep hash, and data against data_root. */
export async function verifyArweave(id        , tx           , data            , digest        , rsaVerify           )                {
  if (tx.id !== id) throw new Error('Arweave header is for a different transaction');
  if (tx.format !== 2) throw new Error('only format-2 Arweave transactions are accepted');
  const sig = b64urlDecode(tx.signature);
  if (!equalBytes(await digest('SHA-256', sig), b64urlDecode(id))) throw new Error('Arweave ID does not match signature');
  const enc = (s        ) => new TextEncoder().encode(s);
  const tags = tx.tags.map((t) => [b64urlDecode(t.name), b64urlDecode(t.value)]);
  const msg = await deepHash([enc('2'), b64urlDecode(tx.owner), b64urlDecode(tx.target), enc(tx.quantity), enc(tx.reward), b64urlDecode(tx.last_tx), tags, enc(tx.data_size), b64urlDecode(tx.data_root)], digest);
  if (!(await rsaVerify(b64urlDecode(tx.owner), sig, msg))) throw new Error('Arweave signature invalid');
  if (String(data.length) !== tx.data_size) throw new Error('Arweave data size mismatch');
  if (!equalBytes(await arweaveDataRoot(data, digest), b64urlDecode(tx.data_root))) throw new Error('Arweave data_root mismatch');
}


//# sourceURL=lib/cid.ts