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

// Vulnerability records by id. A record is kept in the shape `parseVuln` gave it, so one
// stored by an older shape (one with no `rating`) is read again from OSV: bump
// RECORD_SCHEMA whenever the record gains or changes a field.
export const RECORD_SCHEMA = 2;
export const vulnCache: VulnCache = {
  get: async (id) => {
    const stored = await cache<VulnRecord & { schema?: number }>('vulns', 'readonly', (store) => store.get(id));
    if (!stored || stored.schema !== RECORD_SCHEMA) return undefined;
    const { schema: _schema, ...record } = stored;
    return record;
  },
  put: async (record) => { await cache('vulns', 'readwrite', (store) => store.put({ ...record, schema: RECORD_SCHEMA }, record.id)); },
};
