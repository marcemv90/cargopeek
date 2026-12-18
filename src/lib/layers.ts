// Worker client with an IndexedDB cache. Layers are immutable, so their
// indexes are cached forever by digest.
import { cache } from './cache';
import type { Descriptor } from './image';
import { authHeader, signOut, signedInAs } from './login';
import type { ExtractResult, IndexResult, WorkerMessage, WorkerRequest } from './protocol';
import type { ImageRef } from './ref';

type Request = DistributiveOmit<WorkerRequest, 'id' | 'auth'>;
type DistributiveOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never;

let sequence = 0;
function runWorker<T>(message: Request, onProgress?: ((received: number) => void) | null, signal?: AbortSignal): Promise<T> {
  // The account goes to the worker in the message, for this job only.
  const auth = authHeader(message.ref.registry);
  return new Promise<T>((resolve, reject) => {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    const finish = () => { worker.terminate(); signal?.removeEventListener('abort', abort); };
    const abort = () => { finish(); reject(new DOMException('Aborted', 'AbortError')); };
    if (signal?.aborted) return abort();
    signal?.addEventListener('abort', abort);
    worker.onmessage = ({ data }: MessageEvent<WorkerMessage>) => {
      if ('progress' in data) return onProgress?.(data.progress);
      finish();
      if ('error' in data) {
        // The registry does not take the account any more: forget it here too.
        if (data.code === 'login' && auth) signOut(message.ref.registry);
        reject(new Error(data.error));
      }
      else resolve(data.result as T);
    };
    // The worker catches its own errors and sends them as messages, so this is
    // the script itself failing: it did not load (the page was open while a new
    // version replaced the file, a proxy or an extension blocked it) or it threw
    // while starting. A script that does not load gives an empty message.
    worker.onerror = (event) => {
      finish();
      reject(new Error(event.message ? `Layer worker failed: ${event.message}` : 'The layer worker could not start. Reload the page; if it keeps failing, check that nothing blocks the script.'));
    };
    worker.postMessage({ id: ++sequence, ...message, ...(auth ? { auth } : {}) } satisfies WorkerRequest);
  });
}

// Bump when the stored index changes shape, or when a rule that fills it
// changes what it finds (the secret findings are kept here). Older records are
// read again and overwritten (version 1 was a bare list of entries without
// owners, version 2 had no package lists, version 3 no secrets, version 4 took
// `${NAME:?message}` of a shell script for a password, version 6 kept the hash
// of the files a tag comparison needs, version 7 reads the rpm databases and
// keeps the architecture, size and license of each package, version 8 reads the
// libraries inside Java archives and Go programs, Ruby gems, Composer's
// installed.json and .NET's deps.json, version 9 names the libraries of a jar with
// no Maven descriptor by its file name, version 10 reads the release of Apache Tomcat
// from the manifest of its jars).
const CACHE_VERSION = 10;
interface Cached {
  version: number;
  index: IndexResult;
}

export async function indexLayer(ref: ImageRef, layer: Descriptor, onProgress?: (received: number) => void, signal?: AbortSignal): Promise<IndexResult> {
  const cached = await cache<Cached>('layers', 'readonly', (store) => store.get(layer.digest));
  if (cached?.version === CACHE_VERSION) return cached.index;
  // What an account could read is not kept: nothing of an image read while signed in is
  // written to this browser. (A layer read before is still used from the cache above.) Asked
  // before the job, because the account may be forgotten while it runs.
  const signedIn = signedInAs(ref.registry) !== undefined;
  const index = await runWorker<IndexResult>({ action: 'index', ref, layer }, onProgress, signal);
  if (!signedIn) await cache('layers', 'readwrite', (store) => store.put({ version: CACHE_VERSION, index } satisfies Cached, layer.digest));
  return index;
}

export const extractFile = (ref: ImageRef, layer: Descriptor, path: string, signal?: AbortSignal): Promise<ExtractResult> =>
  runWorker<ExtractResult>({ action: 'extract', ref, layer, path }, null, signal);
