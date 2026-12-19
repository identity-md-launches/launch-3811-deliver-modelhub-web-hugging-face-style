import type { CID } from 'multiformats/cid';
import { checkInput, fail, IpfsVerifyError, Proof, transportLimit } from './proof';

export { IpfsVerifyError, parseIpfsCid, verifyCar, type IpfsVerifyCode } from './proof';

/** Gateway request options. maxBytes bounds the reconstructed file, separately from CAR limits. */
export interface IpfsFetchOptions {
  cid: string | CID;
  gatewayUrl: string;
  maxBytes: number;
  signal?: AbortSignal;
  /** Optional browser fetch implementation for testing or transport instrumentation. */
  fetch?: typeof globalThis.fetch;
}

/** Retrieve a verified file through a gateway base URL with or without a trailing /ipfs/.
 * Rejects with IpfsVerifyError on cancellation, timeout, transport or proof failure.
 */
export async function fetchVerifiedIpfsFile({
  cid, gatewayUrl, maxBytes, signal, fetch: request = globalThis.fetch,
}: IpfsFetchOptions): Promise<Uint8Array> {
  const root = checkInput(cid, maxBytes);
  if (signal?.aborted) fail('ABORTED');
  const controller = new AbortController();
  const abort = () => controller.abort();
  const deadline = Date.now() + 20_000;
  const timer = setTimeout(abort, 20_000);
  signal?.addEventListener('abort', abort, { once: true });
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let completed = false;

  async function retrieve() {
    const url = new URL(gatewayUrl);
    const base = url.pathname.replace(/\/+$/, '');
    url.pathname = base + (base.endsWith('/ipfs') ? '/' : '/ipfs/') + root.toString();
    url.search = '?format=car';
    url.hash = '';
    const response = await request(url.href, {
      method: 'GET', redirect: 'error', signal: controller.signal,
      headers: { Accept: 'application/vnd.ipld.car; version=1; order=dfs; dups=y' },
    });
    if (controller.signal.aborted) {
      void response.body?.cancel().catch(() => {});
      fail('ABORTED');
    }
    reader = response.body?.getReader();
    if (response.status !== 200 || response.redirected) fail('HTTP_ERROR');
    const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (mime !== 'application/vnd.ipld.car') fail('CONTENT_TYPE');
    if (!reader) fail('INCOMPLETE_CAR');

    const proof = new Proof(root, maxBytes);
    let buffer = new Uint8Array(64 * 1024);
    let used = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (controller.signal.aborted || Date.now() >= deadline) fail('ABORTED');
      if (done) break;
      const end = used + value.length;
      if (end > transportLimit) fail('TRANSPORT_LIMIT');
      if (end > buffer.length) {
        const expanded = new Uint8Array(Math.min(transportLimit, Math.max(buffer.length * 2, end)));
        expanded.set(buffer);
        buffer = expanded;
      }
      buffer.set(value, used);
      used = end;
      proof.scan(buffer.subarray(0, used));
    }
    const result = proof.finish(used);
    if (Date.now() >= deadline) fail('ABORTED');
    completed = true;
    return result;
  }

  try {
    // Also bound injected transports that ignore AbortSignal.
    const stopped = new Promise<never>((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(new IpfsVerifyError('ABORTED')), { once: true });
    });
    return await Promise.race([retrieve(), stopped]);
  } catch (error) {
    if (controller.signal.aborted) fail('ABORTED');
    if (error instanceof IpfsVerifyError) throw error;
    return fail('HTTP_ERROR');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    if (!completed) {
      void reader?.cancel().catch(() => {});
      abort();
    }
    reader?.releaseLock();
  }
}
