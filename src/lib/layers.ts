// Worker client with an IndexedDB cache. Layers are immutable, so their
// indexes are cached forever by digest.
import type { Descriptor } from './image';
import type { ExtractResult, IndexResult, WorkerMessage, WorkerRequest } from './protocol';
import type { ImageRef } from './ref';

let db: Promise<IDBDatabase | null> | undefined;
const openDb = () => (db ||= new Promise((resolve) => {
  try {
    const req = indexedDB.open('cargopeek', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('layers');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  } catch { resolve(null); }
}));

async function cache<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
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

type Request = DistributiveOmit<WorkerRequest, 'id'>;
type DistributiveOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never;

let sequence = 0;
function runWorker<T>(message: Request, onProgress?: ((received: number) => void) | null, signal?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    const finish = () => { worker.terminate(); signal?.removeEventListener('abort', abort); };
    const abort = () => { finish(); reject(new DOMException('Aborted', 'AbortError')); };
    if (signal?.aborted) return abort();
    signal?.addEventListener('abort', abort);
    worker.onmessage = ({ data }: MessageEvent<WorkerMessage>) => {
      if ('progress' in data) return onProgress?.(data.progress);
      finish();
      if ('error' in data) reject(new Error(data.error));
      else resolve(data.result as T);
    };
    worker.onerror = () => { finish(); reject(new Error('Layer worker failed')); };
    worker.postMessage({ id: ++sequence, ...message } satisfies WorkerRequest);
  });
}

// Bump when the stored index changes shape. Older records are read again and
// overwritten (version 1 was a bare list of entries without owners).
const CACHE_VERSION = 2;
interface Cached {
  version: number;
  index: IndexResult;
}

export async function indexLayer(ref: ImageRef, layer: Descriptor, onProgress?: (received: number) => void, signal?: AbortSignal): Promise<IndexResult> {
  const cached = await cache<Cached>('readonly', (store) => store.get(layer.digest));
  if (cached?.version === CACHE_VERSION) return cached.index;
  const index = await runWorker<IndexResult>({ action: 'index', ref, layer }, onProgress, signal);
  await cache('readwrite', (store) => store.put({ version: CACHE_VERSION, index } satisfies Cached, layer.digest));
  return index;
}

export const extractFile = (ref: ImageRef, layer: Descriptor, path: string, signal?: AbortSignal): Promise<ExtractResult> =>
  runWorker<ExtractResult>({ action: 'extract', ref, layer, path }, null, signal);
