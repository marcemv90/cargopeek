// Downloads, decompresses and reads layers off the main thread.
import { Decompress } from 'fzstd';
import { openBlob } from './api';
import type { Descriptor } from './image';
import type { ExtractResult, IndexResult, WorkerMessage, WorkerRequest } from './protocol';
import type { ImageRef } from './ref';
import { readTar } from './tar';

const MAX_PREVIEW = 1 << 20;
// /etc/passwd and /etc/group are small. Anything bigger is not read.
const MAX_ACCOUNTS = 256 << 10;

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
    let last = 0;
    const progress = (received: number) => {
      if (Date.now() - last < 200) return;
      last = Date.now();
      post({ id, progress: received });
    };
    const stream = await layerStream(ref, layer, progress);
    if (data.action === 'index') {
      const result: IndexResult = { entries: [], passwd: null, group: null };
      await readTar(stream, async (entry, readContent) => {
        result.entries.push(entry);
        if (entry.type !== 'file' || entry.size > MAX_ACCOUNTS) return;
        if (entry.path === 'etc/passwd') result.passwd = new TextDecoder().decode(await readContent());
        else if (entry.path === 'etc/group') result.group = new TextDecoder().decode(await readContent());
      });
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
    post({ id, error: err instanceof Error && err.message ? err.message : String(err) });
  }
};
