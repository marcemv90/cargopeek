// Worker client with an IndexedDB cache. Layers are immutable, so their
// indexes are cached forever by digest.
let db;
const openDb = () => (db ||= new Promise((resolve) => {
  try {
    const req = indexedDB.open('cargopeek', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('layers');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  } catch { resolve(null); }
}));

async function cache(mode, run) {
  const database = await openDb();
  if (!database) return undefined;
  return new Promise((resolve) => {
    try {
      const req = run(database.transaction('layers', mode).objectStore('layers'));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(undefined);
    } catch { resolve(undefined); }
  });
}

let sequence = 0;
function runWorker(message, onProgress, signal) {
  return new Promise((resolve, reject) => {
    const worker = new Worker('/js/worker.js', { type: 'module' });
    const finish = () => { worker.terminate(); signal?.removeEventListener('abort', abort); };
    const abort = () => { finish(); reject(new DOMException('Aborted', 'AbortError')); };
    if (signal?.aborted) return abort();
    signal?.addEventListener('abort', abort);
    worker.onmessage = ({ data }) => {
      if (data.progress !== undefined) return onProgress?.(data.progress);
      finish();
      if (data.error) reject(new Error(data.error));
      else resolve(data.result);
    };
    worker.onerror = () => { finish(); reject(new Error('Layer worker failed')); };
    worker.postMessage({ id: ++sequence, ...message });
  });
}

export async function indexLayer(ref, layer, onProgress, signal) {
  const cached = await cache('readonly', (store) => store.get(layer.digest));
  if (cached) return cached;
  const entries = await runWorker({ action: 'index', ref, layer }, onProgress, signal);
  await cache('readwrite', (store) => store.put(entries, layer.digest));
  return entries;
}

export const extractFile = (ref, layer, path, signal) => runWorker({ action: 'extract', ref, layer, path }, null, signal);
