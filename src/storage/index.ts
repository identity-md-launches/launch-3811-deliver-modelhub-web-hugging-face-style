export interface Cache {
  /** False in memory mode. Entries then belong only to this handle and
   * disappear on close or reload. Earlier disk entries aren't copied over. */
  readonly persistent: boolean;
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
  clear(): Promise<void>;
  close(): void;
}

const storeName = 'entries';

function connect(name: string): Promise<IDBDatabase | undefined> {
  return new Promise((resolve) => {
    const request = globalThis.indexedDB.open(name, 1);
    let blocked = false;
    request.onblocked = () => {
      blocked = true;
      resolve(undefined);
    };
    request.onerror = () => resolve(undefined);
    request.onupgradeneeded = () => {
      if (blocked) request.transaction?.abort();
      else request.result.createObjectStore(storeName);
    };
    request.onsuccess = () => {
      if (blocked) request.result.close();
      else resolve(request.result);
    };
  });
}

// Wait for commit, since a successful request can still be rolled back.
function transact<T>(db: IDBDatabase, mode: IDBTransactionMode,
  issue: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    tx.onabort = () => reject(tx.error);
    const request = issue(tx.objectStore(storeName));
    tx.oncomplete = () => resolve(request.result);
  });
}

/** Storage failures retry the operation in an isolated in-memory cache.
 * Check persistent after operations. While false, changes (including deletes)
 * are lost on close or reload, and reopening may expose older disk entries.
 * Explicit close and database upgrades retire the handle permanently. */
export async function openCache({ name = 'modelhub-web' }: { name?: string } = {}): Promise<Cache> {
  let db = await connect(name).catch(() => undefined);
  const memory = new Map<string, unknown>();
  let closed = false;

  function disconnect() {
    db?.close();
    db = undefined;
  }

  function close() {
    closed = true;
    // Future reads must reach the closed check even if a load is still pending.
    pending.delete(cache);
    disconnect();
    memory.clear();
  }

  if (db) {
    db.onversionchange = close;
    db.onclose = disconnect;
  }

  async function run<T>(mode: IDBTransactionMode, issue: (store: IDBObjectStore) => IDBRequest<T>,
    fallback: () => T): Promise<T> {
    if (closed) throw new Error('Cache is closed');
    if (db) {
      try {
        return await transact(db, mode, issue);
      } catch (error) {
        if (closed || (error as DOMException | null)?.name === 'DataCloneError') throw error;
        disconnect();
      }
    }
    return fallback();
  }

  const cache: Cache = {
    get persistent() { return !!db; },
    get: (key) => run('readonly', store => store.get(key), () => structuredClone(memory.get(key))),
    async set(key, value) {
      await run('readwrite', store => store.put(value, key), () => {
        memory.set(key, structuredClone(value));
        return key;
      });
    },
    async delete(key) {
      await run('readwrite', store => store.delete(key), () => {
        memory.delete(key);
        return undefined;
      });
    },
    async clear() {
      await run('readwrite', store => store.clear(), () => {
        memory.clear();
        return undefined;
      });
    },
    close,
  };
  return cache;
}

// Tag composite and non-JSON ABI values to distinguish e.g. 1n from "1".
function argument(value: unknown): unknown {
  if (typeof value === 'string' && /^0x[0-9a-f]{40}$/i.test(value)) return value.toLowerCase();
  if (typeof value === 'bigint') return ['bigint', String(value)];
  if (value === undefined) return ['undefined'];
  if (value instanceof Uint8Array) return ['bytes', Array.from(value)];
  if (Array.isArray(value)) return ['array', value.map(argument)];
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return ['tuple', Object.keys(record).sort().map(key => [key, argument(record[key])])];
  }
  return value;
}

export function chainKey(call: {
  chainId: number | bigint;
  address: string;
  functionName: string;
  args?: readonly unknown[];
  blockNumber?: bigint | number;
}): string {
  return JSON.stringify(['chain', String(call.chainId), call.address.toLowerCase(),
    call.functionName, argument(call.args ?? []), call.blockNumber?.toString() ?? 'latest']);
}

export function contentKey(kind: string, id: string, verifierVersion: string | number): string {
  return JSON.stringify(['content', kind, id, verifierVersion]);
}

type Entry<T> = { value: T; storedAt: number };
export type CachedResult<T> = Entry<T> & ({ fresh: true } | { fresh: false; error: unknown });
type Policy = { immutable?: boolean; maxAgeMs?: number };

const pending = new WeakMap<Cache, Map<string, Promise<CachedResult<unknown>>>>();

async function refresh<T>(cache: Cache, key: string, policy: Policy,
  load: () => Promise<T>): Promise<CachedResult<T>> {
  const prior = await cache.get<Entry<T>>(key);
  if (prior) {
    const age = Date.now() - prior.storedAt;
    if (policy.immutable || (age >= 0 && age < (policy.maxAgeMs ?? 0))) {
      return { ...prior, fresh: true };
    }
  }
  let value: T;
  try {
    value = await load();
  } catch (error) {
    if (!prior) throw error;
    return { ...prior, fresh: false, error };
  }
  const entry = { value, storedAt: Date.now() };
  await cache.set(key, entry);
  return { ...entry, fresh: true };
}

/** Use one value type and freshness policy per key. Mutable entries default
 * to immediate revalidation. Only successful loads advance storedAt. */
export function cached<T>(cache: Cache, key: string, policy: Policy,
  load: () => Promise<T>): Promise<CachedResult<T>> {
  let requests = pending.get(cache);
  if (!requests) {
    requests = new Map();
    pending.set(cache, requests);
  }
  const active = requests.get(key);
  if (active) return active as Promise<CachedResult<T>>;
  const result = refresh(cache, key, policy, load).finally(() => requests.delete(key));
  requests.set(key, result);
  return result;
}
