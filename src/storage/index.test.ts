// @vitest-environment node
import { IDBDatabase, IDBFactory, IDBVersionChangeEvent } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cached, chainKey, contentKey, openCache } from '../cache';

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('commits cloned bigint and bytes across reopen, delete and clear', async () => {
  const first = await openCache();
  expect(first.persistent).toBe(true);
  const fixture = { size: 2n ** 80n, bytes: new Uint8Array([0, 255]) };
  await first.set('fixture', fixture);
  fixture.bytes.fill(1);
  first.close();
  const next = await openCache();
  const read = await next.get<typeof fixture>('fixture');
  expect(read).toStrictEqual({ size: fixture.size, bytes: new Uint8Array([0, 255]) });
  read!.bytes.fill(2);
  expect((await next.get<typeof fixture>('fixture'))?.bytes[1]).toBe(255);
  await next.set('other', 0);
  await next.delete('fixture');
  expect(await next.get('fixture')).toBeUndefined();
  expect(await next.get('other')).toBe(0);
  await next.clear();
  expect(await next.get('other')).toBeUndefined();
  next.close();
});

it('namespaces calls and normalizes only address strings in arguments', () => {
  const address = '0x' + 'Ab'.repeat(20);
  const call = { chainId: 1, address, functionName: 'fixture', args: [address, 1n, 'QmCase'] };
  const key = chainKey(call);
  expect(chainKey({ ...call, address: address.toLowerCase(),
    args: [address.toLowerCase(), 1n, 'QmCase'] })).toBe(key);
  for (const change of [{ chainId: 2 }, { address: '0x' + 'cd'.repeat(20) },
    { functionName: 'other' }, { args: [address, '1', 'QmCase'] },
    { args: [address, 1n, 'qmcase'] }, { blockNumber: 0n }]) {
    expect(chainKey({ ...call, ...change })).not.toBe(key);
  }
  expect(new Set([key, contentKey('manifest', 'QmCase', 1), contentKey('manifest', 'qmcase', 1),
    contentKey('manifest', 'QmCase', 2), contentKey('readme', 'QmCase', 1)]).size).toBe(5);
});

it('refreshes at the TTL boundary and preserves stale time until recovery', async () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(100);
  const cache = await openCache();
  const error = new Error('offline');
  const load = vi.fn(async () => 2).mockResolvedValueOnce(1).mockRejectedValueOnce(error);
  const read = () => cached(cache, 'mutable', { immutable: false, maxAgeMs: 10 }, load);
  const first = await read();
  clock.mockReturnValue(109);
  expect(await read()).toEqual(first);
  expect(load).toHaveBeenCalledTimes(1);
  clock.mockReturnValue(110);
  expect(await read()).toEqual({ value: 1, storedAt: 100, fresh: false, error });
  clock.mockReturnValue(111);
  expect(await read()).toEqual({ value: 2, storedAt: 111, fresh: true });
  cache.close();
});

it('shares simultaneous misses, retries rejection and retains immutable values', async () => {
  const cache = await openCache();
  const load = vi.fn(async () => 42n).mockRejectedValueOnce(new Error('miss'));
  const read = () => cached(cache, 'immutable', { immutable: true, maxAgeMs: 0 }, load);
  const failures = await Promise.allSettled([read(), read()]);
  expect(failures.map(f => f.status)).toEqual(['rejected', 'rejected']);
  expect(load).toHaveBeenCalledTimes(1);
  const [a, b] = await Promise.all([read(), read()]);
  expect(a.value).toBe(42n);
  expect(b).toEqual(a);
  expect(await read()).toEqual(a);
  expect(load).toHaveBeenCalledTimes(2);
  cache.close();
});

it.each(['absent', 'denied', 'transaction failure'])('uses isolated memory when %s', async mode => {
  if (mode === 'absent') vi.stubGlobal('indexedDB', undefined);
  if (mode === 'denied') vi.spyOn(indexedDB, 'open').mockImplementation(() => { throw Error('denied'); });
  const cache = await openCache();
  if (mode === 'transaction failure') {
    vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementationOnce(() => { throw Error('quota'); });
  }
  const bytes = new Uint8Array([1]);
  await cache.set('k', [bytes, 3n]);
  expect(cache.persistent).toBe(false);
  bytes.fill(0);
  expect(await cache.get('k')).toStrictEqual([new Uint8Array([1]), 3n]);
  cache.close();
  await expect(cache.get('k')).rejects.toThrow(/closed/);
  const next = await openCache();
  expect(await next.get('k')).toBeUndefined();
  next.close();
});

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

it('releases the connection on version change and rejects closed operations', async () => {
  const name = 'upgrade-test';
  const cache = await openCache({ name });
  const upgraded = await result(indexedDB.open(name, 2));
  upgraded.close();
  expect(cache.persistent).toBe(false);
  await expect(cache.get('k')).rejects.toThrow(/closed/);
  cache.close();
  await expect(cache.get('k')).rejects.toThrow(/closed/);
  await expect(cache.set('k', 1)).rejects.toThrow(/closed/);
  await expect(cache.delete('k')).rejects.toThrow(/closed/);
  await expect(cache.clear()).rejects.toThrow(/closed/);
});

it('falls back on blocked open and releases any late connection', async () => {
  (await openCache({ name: 'blocked-test' })).close();
  const request = indexedDB.open('blocked-test');
  const open = vi.spyOn(indexedDB, 'open').mockReturnValueOnce(request);
  const ready = openCache();
  request.dispatchEvent(new IDBVersionChangeEvent('blocked'));
  const cache = await ready;
  expect(cache.persistent).toBe(false);
  await cache.set('key', true);
  expect(await cache.get('key')).toBe(true);
  open.mockRestore();
  await result(indexedDB.deleteDatabase('blocked-test'));
  cache.close();
});

it('keeps a closed handle from joining an outstanding cache hit', async () => {
  const cache = await openCache();
  const load = vi.fn(async () => 10);
  const read = () => cached(cache, 'fixture', { immutable: true }, load);
  const saved = await read();
  const first = read();
  cache.close();
  await expect(read()).rejects.toThrow(/closed/);
  expect(await first).toEqual(saved);
  expect(load).toHaveBeenCalledTimes(1);
});

it('revalidates mutable entries when the clock moves behind storedAt', async () => {
  const cache = await openCache();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(100);
  const load = vi.fn(async () => 2).mockResolvedValueOnce(1);
  const read = () => cached(cache, 'clock', { maxAgeMs: 10 }, load);
  await read();
  clock.mockReturnValue(80);
  expect(await read()).toEqual({ value: 2, storedAt: 80, fresh: true });
  cache.close();
});

it('retries an aborted write in memory and leaves disk untouched', async () => {
  const name = 'abort-test';
  const cache = await openCache({ name });
  await cache.set('key', 1n);
  const transaction = IDBDatabase.prototype.transaction;
  vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementationOnce(function (
    this: IDBDatabase, ...args: Parameters<IDBDatabase['transaction']>
  ) {
    const tx = transaction.apply(this, args);
    queueMicrotask(() => tx.abort());
    return tx;
  });
  await cache.set('key', 2n);
  expect(cache.persistent).toBe(false);
  expect(await cache.get('key')).toBe(2n);
  cache.close();
  const reopened = await openCache({ name });
  expect(await reopened.get('key')).toBe(1n);
  reopened.close();
});

it('distinguishes typed arguments and canonicalizes nested tuples', () => {
  const address = '0x' + 'AB'.repeat(20);
  const key = (arg: unknown) => chainKey({ chainId: 1, address, functionName: 'fixture', args: [arg] });
  expect(key({ owner: address, index: 5n })).toBe(key({ index: 5n, owner: address.toLowerCase() }));
  expect(new Set([1n, 1, '1', ['bigint', '1'], new Uint8Array([1]), [1], null, undefined]
    .map(key)).size).toBe(8);
});
