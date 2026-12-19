import { CarBufferReader } from '@ipld/car/buffer-reader';
import * as pb from '@ipld/dag-pb';
import { sha256 } from '@noble/hashes/sha2.js';
import { CID } from 'multiformats/cid';
import { equals } from 'multiformats/bytes';
import { code as raw } from 'multiformats/codecs/raw';

/** Stable failure categories for identifier, gateway and proof errors. */
export type IpfsVerifyCode =
  | 'INVALID_IDENTIFIER' | 'UNSUPPORTED_CID' | 'HTTP_ERROR' | 'CONTENT_TYPE'
  | 'TRANSPORT_LIMIT' | 'PROOF_LIMIT' | 'INCOMPLETE_CAR' | 'MISSING_ROOT'
  | 'MISSING_LINK' | 'BLOCK_HASH_MISMATCH' | 'UNIXFS_INVALID' | 'FILE_TOO_LARGE' | 'ABORTED';

/** A retrieval or verification failure. Branch on code instead of message. */
export class IpfsVerifyError extends Error {
  constructor(readonly code: IpfsVerifyCode, message: string = code) {
    super(message);
    this.name = 'IpfsVerifyError';
  }
}

export function fail(code: IpfsVerifyCode): never {
  throw new IpfsVerifyError(code);
}

function supported(cid: CID): CID {
  if ((cid.code !== raw && cid.code !== pb.code) ||
      cid.multihash.code !== 0x12 || cid.multihash.size !== 32) fail('UNSUPPORTED_CID');
  return cid;
}

/** Parse a bare CID or exact ipfs:// URI for a raw or DAG-PB SHA-256 block. */
export function parseIpfsCid(text: string): CID {
  try {
    const id = text.replace(/^ipfs:\/\//, '');
    if (id.length > 256 || !/^[a-zA-Z0-9]+$/.test(id)) fail('INVALID_IDENTIFIER');
    return supported(CID.parse(id));
  } catch (error) {
    if (error instanceof IpfsVerifyError) throw error;
    return fail('INVALID_IDENTIFIER');
  }
}

export const transportLimit = 8 * 1024 * 1024;
const blockLimit = 2 * 1024 * 1024;

// Read a bounded unsigned varint. A partial length can straddle two chunks.
function integer(bytes: Uint8Array, start: number): [number, number] | undefined {
  let n = 0;
  for (let i = start; i < bytes.length; i++) {
    n += (bytes[i] & 127) * 2 ** (7 * (i - start));
    if (i - start > 7 || !Number.isSafeInteger(n)) throw new RangeError();
    if (bytes[i] < 128) return [n, i + 1];
  }
}

type Blocks = Map<string, Uint8Array>;

// The caller retains the prefix. Only advance past complete CAR sections.
export class Proof {
  private offset = 0;
  private count = 0;
  private blocks: Blocks = new Map();

  private walk: Generator<string, Part>;
  private state: IteratorResult<string, Part>;

  constructor(private root: CID, maxBytes: number) {
    this.walk = traverse(this.blocks, root, maxBytes);
    this.state = this.walk.next();
  }

  scan(bytes: Uint8Array): void {
    if (bytes.length > transportLimit) fail('TRANSPORT_LIMIT');
    try {
      while (this.offset < bytes.length) {
        const section = integer(bytes, this.offset);
        if (!section) return;
        const [length, start] = section;
        const end = start + length;
        if (!length) fail('INCOMPLETE_CAR');
        if (this.offset === 0) {
          if (end > transportLimit) fail('TRANSPORT_LIMIT');
          if (end > bytes.length) return;
          // Validate the header only. Its roots are never authoritative.
          if (CarBufferReader.fromBytes(bytes.subarray(0, end)).version !== 1) fail('INCOMPLETE_CAR');
        } else {
          // Supported binary CIDs occupy 34 (v0) or 36 (v1) bytes.
          if (this.count >= 256 || length > blockLimit + 36) fail('PROOF_LIMIT');
          if (end > bytes.length) return;
          const [cid, data] = CID.decodeFirst(bytes.subarray(start, end));
          supported(cid);
          if (data.length > blockLimit) fail('PROOF_LIMIT');
          const key = cid.toString();
          const prior = this.blocks.get(key);
          if (!equals(sha256(data), cid.multihash.digest) || (prior && !equals(prior, data))) {
            fail('BLOCK_HASH_MISMATCH');
          }
          this.blocks.set(key, data);
          this.count++;
          // Resume only when the next needed block arrives. Even after the
          // file is complete, hash all remaining sections before returning.
          if (!this.state.done && this.state.value === key) {
            try {
              this.state = this.walk.next();
            } catch (error) {
              if (error instanceof IpfsVerifyError) throw error;
              fail('UNIXFS_INVALID');
            }
          }
        }
        this.offset = end;
      }
    } catch (error) {
      if (error instanceof IpfsVerifyError) throw error;
      fail('INCOMPLETE_CAR');
    }
  }

  finish(length: number): Uint8Array {
    if (!this.offset || this.offset !== length) fail('INCOMPLETE_CAR');
    try {
      if (!this.state.done) fail(this.blocks.has(this.root.toString()) ? 'MISSING_LINK' : 'MISSING_ROOT');
      return assemble(this.state.value);
    } catch (error) {
      if (error instanceof IpfsVerifyError) throw error;
      return fail('UNIXFS_INVALID');
    }
  }
}

// UnixFS.unmarshal defaults a missing Type to File and discards filesize.
// Decode the file fields explicitly so both constraints can be checked.
function fileFields(bytes: Uint8Array, linkCount: number) {
  let pos = 0;
  function read() {
    const [value, next] = integer(bytes, pos) ?? fail('UNIXFS_INVALID');
    pos = next;
    return value;
  }
  let file = false;
  let data: Uint8Array | undefined;
  let size: number | undefined;
  const sizes: number[] = [];
  while (pos < bytes.length) {
    const tag = read();
    switch (tag) {
      case 8:
        if (file || read() !== 2) fail('UNIXFS_INVALID');
        file = true;
        break;
      case 18: {
        if (data) fail('UNIXFS_INVALID');
        const length = read();
        data = bytes.subarray(pos, pos + length);
        pos += length;
        break;
      }
      case 24:
        if (size !== undefined) fail('UNIXFS_INVALID');
        size = read();
        break;
      case 32:
        if (sizes.length >= linkCount) fail('UNIXFS_INVALID');
        sizes.push(read());
        break;
      case 40: case 48: case 56: // hashType, fanout, mode
        read();
        break;
      case 66: { // mtime
        const length = read();
        pos += length;
        break;
      }
      default: fail('UNIXFS_INVALID');
    }
  }
  if (!file || pos !== bytes.length || sizes.length !== linkCount) fail('UNIXFS_INVALID');
  return { data, sizes, size };
}

interface Part {
  data: Uint8Array;
  children: Part[];
  size: number;
  height: number;
  offset?: number;
}

function* traverse(blocks: Blocks, root: CID, maxBytes: number): Generator<string, Part> {
  const active = new Set<string>();
  const cache = new Map<string, Part>();

  function* visit(cid: CID, depth: number, remaining: number): Generator<string, Part> {
    const key = supported(cid).toString();
    const known = cache.get(key);
    if (depth + (known?.height ?? 0) > 32) fail('PROOF_LIMIT');
    if (known) {
      if (known.size > remaining) fail('FILE_TOO_LARGE');
      return known;
    }
    if (active.has(key)) fail('UNIXFS_INVALID');
    active.add(key);
    if (!blocks.has(key)) yield key;
    const block = blocks.get(key) ?? fail(depth ? 'MISSING_LINK' : 'MISSING_ROOT');
    const part: Part = { data: block, children: [], size: block.length, height: 0 };
    if (cid.code === pb.code) {
      const node = pb.decode(block);
      const fields = fileFields(node.Data ?? fail('UNIXFS_INVALID'), node.Links.length);
      part.data = fields.data ?? new Uint8Array();
      part.size = part.data.length;
      if (part.size > remaining) fail('FILE_TOO_LARGE');
      for (const [i, link] of node.Links.entries()) {
        const child = yield* visit(link.Hash, depth + 1, remaining - part.size);
        if (child.size !== fields.sizes[i]) fail('UNIXFS_INVALID');
        part.size += child.size;
        part.height = Math.max(part.height, child.height + 1);
        part.children.push(child);
      }
      if (fields.size !== undefined && fields.size !== part.size) fail('UNIXFS_INVALID');
    }
    if (part.size > remaining) fail('FILE_TOO_LARGE');
    active.delete(key);
    cache.set(key, part);
    return part;
  }

  return yield* visit(root, 0, maxBytes);
}

function assemble(file: Part) {
  // Size the DAG before allocation. Copy repeated subtrees from the first
  // occurrence to avoid exponential walks, including repeated empty files.
  const output = new Uint8Array(file.size);
  let cursor = 0;
  function write(part: Part) {
    if (part.offset !== undefined) {
      output.copyWithin(cursor, part.offset, part.offset + part.size);
      cursor += part.size;
      return;
    }
    part.offset = cursor;
    output.set(part.data, cursor);
    cursor += part.data.length;
    part.children.forEach(write);
  }
  write(file);
  return output;
}

export function checkInput(cid: CID | string, maxBytes: number): CID {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) fail('FILE_TOO_LARGE');
  return parseIpfsCid(typeof cid === 'string' ? cid : cid?.toString());
}

/** Authenticate every CARv1 block and rebuild only the requested file, up to maxBytes inclusive. */
export async function verifyCar(
  carBytes: Uint8Array, cid: CID | string, { maxBytes }: { maxBytes: number },
): Promise<Uint8Array> {
  const root = checkInput(cid, maxBytes);
  const proof = new Proof(root, maxBytes);
  proof.scan(carBytes);
  return proof.finish(carBytes.length);
}
