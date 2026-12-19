type Bytes = Uint8Array<ArrayBuffer>;
type DeepHashValue = Bytes | readonly DeepHashValue[];

const encoder = new TextEncoder();
const maxChunkSize = 256 * 1024;
const minChunkSize = 32 * 1024;

function concatenate(parts: readonly Bytes[]): Bytes {
  const result = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

async function hash(algorithm: 'SHA-256' | 'SHA-384', ...parts: Bytes[]): Promise<Bytes> {
  const input = parts.length === 1 ? parts[0] : concatenate(parts);
  return new Uint8Array(await crypto.subtle.digest(algorithm, input));
}

export function sha256(bytes: Bytes): Promise<Bytes> {
  return hash('SHA-256', bytes);
}

export async function deepHash(value: DeepHashValue, signal: AbortSignal): Promise<Bytes> {
  signal.throwIfAborted();
  if (value instanceof Uint8Array) {
    const tag = await hash('SHA-384', encoder.encode(`blob${value.length}`));
    return hash('SHA-384', tag, await hash('SHA-384', value));
  }
  let accumulator = await hash('SHA-384', encoder.encode(`list${value.length}`));
  for (const child of value) {
    accumulator = await hash('SHA-384', accumulator, await deepHash(child, signal));
  }
  return accumulator;
}

interface MerkleNode {
  hash: Bytes;
  end: number;
}

function encodeOffset(offset: number): Bytes {
  const bytes = new Uint8Array(32);
  new DataView(bytes.buffer).setBigUint64(24, BigInt(offset));
  return bytes;
}

export async function computeDataRoot(data: Bytes, signal: AbortSignal): Promise<Bytes> {
  let layer: MerkleNode[] = [];
  let start = 0;
  for (;;) {
    signal.throwIfAborted();
    const remaining = data.length - start;
    const tail = remaining - maxChunkSize;
    const size = tail > 0 && tail < minChunkSize
      ? Math.ceil(remaining / 2)
      : Math.min(remaining, maxChunkSize);
    const end = start + size;
    const contentHash = await sha256(data.subarray(start, end));
    layer.push({
      hash: await hash('SHA-256', await sha256(contentHash), await sha256(encodeOffset(end))),
      end,
    });
    // The final remainder is included even when it is an empty chunk.
    if (remaining < maxChunkSize) break;
    start = end;
  }
  while (layer.length > 1) {
    const parents: MerkleNode[] = [];
    for (let index = 0; index < layer.length; index += 2) {
      signal.throwIfAborted();
      const left = layer[index];
      const right = layer[index + 1];
      parents.push(right ? {
        hash: await hash('SHA-256',
          await sha256(left.hash),
          await sha256(right.hash),
          await sha256(encodeOffset(left.end))),
        end: right.end,
      } : left);
    }
    layer = parents;
  }
  return layer[0].hash;
}
