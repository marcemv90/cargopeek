// IndexedDB behind the layer indexes and the vulnerability records. Both are
// only a cache: when the database is missing or fails, everything is read
// again and nothing breaks.
import type { VulnCache, VulnRecord } from './osv';

export type StoreName = 'layers' | 'vulns';
const STORES: StoreName[] = ['layers', 'vulns'];

let db: Promise<IDBDatabase | null> | undefined;
const openDb = () => (db ||= new Promise((resolve) => {
  try {
    // Version 2 added the "vulns" store. Version 1 had only "layers".
    const req = indexedDB.open('cargopeek', 2);
    req.onupgradeneeded = () => {
      for (const name of STORES) if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name);
    };
    req.onsuccess = () => {
      // Lets a newer version of the app, open in another tab, upgrade it.
      req.result.onversionchange = () => { req.result.close(); db = undefined; };
      resolve(req.result);
    };
    req.onerror = () => resolve(null);
    // An old tab still holds the previous version open. Work without the cache.
    req.onblocked = () => resolve(null);
  } catch { resolve(null); }
}));

export async function cache<T>(store: StoreName, mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  const database = await openDb();
  if (!database) return undefined;
  return new Promise((resolve) => {
    try {
      const req = run(database.transaction(store, mode).objectStore(store));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(undefined);
    } catch { resolve(undefined); }
  });
}

// Vulnerability records by id.
export const vulnCache: VulnCache = {
  get: (id) => cache<VulnRecord>('vulns', 'readonly', (store) => store.get(id)),
  put: async (record) => { await cache('vulns', 'readwrite', (store) => store.put(record, record.id)); },
};
