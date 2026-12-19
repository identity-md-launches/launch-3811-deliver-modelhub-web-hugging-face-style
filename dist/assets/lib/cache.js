// IndexedDB cache for immutable data only: commits by hash, verified content by CID/Arweave ID.
// Mutable views (repo owner, head, counts) are never cached.
                                                                                                           
const memory = new Map                 ();
export const memoryKV     = { async get(k) { return memory.get(k); }, async set(k, v) { memory.set(k, v); } };
let dbp                              = null;
function open()                       {
  if (!dbp) dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open('modelhub-web', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('immutable');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}
export const idbKV     = {
  async get(key) {
    try {
      const db = await open();
      return await new Promise((resolve) => {
        const r = db.transaction('immutable').objectStore('immutable').get(key);
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => resolve(undefined);
      });
    } catch { return memory.get(key); }
  },
  async set(key, value) {
    memory.set(key, value);
    try {
      const db = await open();
      await new Promise      ((resolve) => {
        const tx = db.transaction('immutable', 'readwrite');
        tx.objectStore('immutable').put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch { /* private mode: memory only */ }
  },
};
export function defaultKV()     {
  return typeof indexedDB !== 'undefined' ? idbKV : memoryKV;
}


//# sourceURL=lib/cache.ts