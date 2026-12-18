// Downloads, decompresses and reads layers off the main thread.
import { Decompress } from 'fzstd';
import { ApiError, openBlob } from './api';
import type { Descriptor } from './image';
import type { ExtractResult, WorkerMessage, WorkerRequest } from './protocol';
import { adoptHeader } from './login';
import type { ImageRef } from './ref';
import { indexLayerStream } from './indexer';
import { readTar } from './tar';

const MAX_PREVIEW = 1 << 20;

function zstdStream(): TransformStream<Uint8Array, Uint8Array> {
  let inner: Decompress;
  return new TransformStream({
    start(controller) { inner = new Decompress((chunk) => controller.enqueue(chunk)); },
    transform(chunk) { inner.push(chunk); },
    flush() { inner.push(new Uint8Array(0), true); },
  });
}

async function layerStream(ref: ImageRef, layer: Descriptor, onBytes: (received: number) => void): Promise<ReadableStream<Uint8Array>> {
  let received = 0;
  let stream = (await openBlob(ref, layer.digest)).pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      received += chunk.length;
      onBytes(received);
      controller.enqueue(chunk);
    },
  }));
  // The DOM typings want ArrayBuffer-backed arrays here; the data is the same.
  if (layer.mediaType.endsWith('gzip')) stream = stream.pipeThrough(new DecompressionStream('gzip') as unknown as TransformStream<Uint8Array, Uint8Array>);
  else if (layer.mediaType.endsWith('zstd')) stream = stream.pipeThrough(zstdStream());
  return stream;
}

const post = (message: WorkerMessage) => self.postMessage(message);

self.onmessage = async ({ data }: MessageEvent<WorkerRequest>) => {
  const { id, ref, layer } = data;
  try {
    if (data.auth) adoptHeader(ref.registry, data.auth);
    let last = 0;
    const progress = (received: number) => {
      if (Date.now() - last < 200) return;
      last = Date.now();
      post({ id, progress: received });
    };
    const stream = await layerStream(ref, layer, progress);
    if (data.action === 'index') {
      const result = await indexLayerStream(stream);
      post({ id, result });
    } else {
      let result: ExtractResult = null;
      await readTar(stream, async (entry, readContent) => {
        if (entry.path !== data.path) return true;
        if (entry.size > MAX_PREVIEW) result = { tooLarge: true };
        else result = { bytes: await readContent() };
        return false;
      });
      post({ id, result });
    }
  } catch (err) {
    post({ id, error: err instanceof Error && err.message ? err.message : String(err), ...(err instanceof ApiError && err.code ? { code: err.code } : {}) });
  }
};
