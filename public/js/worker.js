// Downloads, decompresses and reads layers off the main thread.
import { openBlob } from './api.js';
import { readTar } from './tar.js';
import { Decompress } from '../vendor/fzstd.js';

const MAX_PREVIEW = 1 << 20;

function zstdStream() {
  let inner;
  return new TransformStream({
    start(controller) { inner = new Decompress((chunk) => controller.enqueue(chunk)); },
    transform(chunk) { inner.push(chunk); },
    flush() { inner.push(new Uint8Array(0), true); },
  });
}

async function layerStream(ref, layer, onBytes) {
  let received = 0;
  let stream = (await openBlob(ref, layer.digest)).pipeThrough(new TransformStream({
    transform(chunk, controller) {
      received += chunk.length;
      onBytes(received);
      controller.enqueue(chunk);
    },
  }));
  if (layer.mediaType.endsWith('gzip')) stream = stream.pipeThrough(new DecompressionStream('gzip'));
  else if (layer.mediaType.endsWith('zstd')) stream = stream.pipeThrough(zstdStream());
  return stream;
}

self.onmessage = async ({ data }) => {
  const { id, action, ref, layer, path } = data;
  try {
    let last = 0;
    const progress = (received) => {
      if (Date.now() - last < 200) return;
      last = Date.now();
      self.postMessage({ id, progress: received });
    };
    const stream = await layerStream(ref, layer, progress);
    if (action === 'index') {
      const entries = [];
      await readTar(stream, (entry) => { entries.push(entry); });
      self.postMessage({ id, result: entries });
    } else {
      let result = null;
      await readTar(stream, async (entry, readContent) => {
        if (entry.path !== path) return true;
        if (entry.size > MAX_PREVIEW) result = { tooLarge: true };
        else result = { bytes: await readContent() };
        return false;
      });
      self.postMessage({ id, result });
    }
  } catch (err) {
    self.postMessage({ id, error: err.message || String(err) });
  }
};
