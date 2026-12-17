// A reader for ZIP archives, enough to look inside a JAR: the central directory
// at the end of the file, entries stored or deflated, Zip64 sizes and offsets, and
// data written in front of the archive (a launch script on an executable JAR).
// Framework-free, and the only thing it needs from the platform is
// `DecompressionStream`, which every browser since 2023 and Node 18 have.

const SIG_END = 0x06054b50;
const SIG_ENTRY = 0x02014b50;
const SIG_LOCAL = 0x04034b50;
const SIG_ZIP64_END = 0x06064b50;
const SIG_ZIP64_LOCATOR = 0x07064b50;
const MAX_COMMENT = 0xffff;

const decoder = new TextDecoder();

export interface ZipEntry {
  name: string;
  // 0 stored, 8 deflated. Anything else cannot be read.
  method: number;
  compressed: number;
  size: number;
  // Where the local header starts, in the bytes handed to the reader.
  offset: number;
}

// The entries of the archive whose name `keep` accepts (all of them without it), or
// null when the bytes are not a ZIP archive. Entries that a damaged directory
// describes badly are left out.
export function readZipDirectory(bytes: Uint8Array, keep?: (name: string) => boolean): ZipEntry[] | null {
  if (bytes.length < 22) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - MAX_COMMENT); i--) {
    if (view.getUint32(i, true) === SIG_END) { end = i; break; }
  }
  if (end < 0) return null;

  let count = view.getUint16(end + 10, true);
  let size = view.getUint32(end + 12, true);
  let offset = view.getUint32(end + 16, true);
  // The directory ends where the end record starts, or where the Zip64 one does.
  let directoryEnd = end;
  if (count === 0xffff || size === 0xffffffff || offset === 0xffffffff) {
    if (end < 20 || view.getUint32(end - 20, true) !== SIG_ZIP64_LOCATOR) return null;
    const at = Number(view.getBigUint64(end - 20 + 8, true));
    if (!Number.isSafeInteger(at) || at < 0 || at + 56 > bytes.length || view.getUint32(at, true) !== SIG_ZIP64_END) return null;
    count = Number(view.getBigUint64(at + 32, true));
    size = Number(view.getBigUint64(at + 40, true));
    offset = Number(view.getBigUint64(at + 48, true));
    directoryEnd = at;
  }
  const start = directoryEnd - size;
  // Bytes in front of the archive shift every offset it records.
  const shift = start - offset;
  if (start < 0 || shift < 0) return null;

  const entries: ZipEntry[] = [];
  let p = start;
  for (let i = 0; i < count && p + 46 <= directoryEnd; i++) {
    if (view.getUint32(p, true) !== SIG_ENTRY) break;
    const nameLength = view.getUint16(p + 28, true);
    const extraLength = view.getUint16(p + 30, true);
    const next = p + 46 + nameLength + extraLength + view.getUint16(p + 32, true);
    if (next > directoryEnd) break;
    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLength));
    if (!keep || keep(name)) {
      let compressed = view.getUint32(p + 20, true);
      let plain = view.getUint32(p + 24, true);
      let local = view.getUint32(p + 42, true);
      if (plain === 0xffffffff || compressed === 0xffffffff || local === 0xffffffff) {
        // The real values are in the Zip64 extra field, in this order, for the
        // fields that did not fit.
        let e = p + 46 + nameLength;
        const extraEnd = e + extraLength;
        while (e + 4 <= extraEnd) {
          const id = view.getUint16(e, true);
          const length = view.getUint16(e + 2, true);
          if (id === 1) {
            let q = e + 4;
            const take = (): number => {
              const value = q + 8 <= extraEnd ? Number(view.getBigUint64(q, true)) : -1;
              q += 8;
              return value;
            };
            if (plain === 0xffffffff) plain = take();
            if (compressed === 0xffffffff) compressed = take();
            if (local === 0xffffffff) local = take();
            break;
          }
          e += 4 + length;
        }
      }
      if (Number.isSafeInteger(plain) && plain >= 0 && Number.isSafeInteger(compressed) && compressed >= 0 && Number.isSafeInteger(local) && local >= 0) {
        entries.push({ name, method: view.getUint16(p + 10, true), compressed, size: plain, offset: local + shift });
      }
    }
    p = next;
  }
  return entries;
}

// Inflates raw deflate data. Stops, and says null, when the output passes `limit`
// or the data is not deflate: an archive can claim any size.
async function inflate(data: Uint8Array, limit: number): Promise<Uint8Array | null> {
  const source = new ReadableStream<BufferSource>({ start(controller) { controller.enqueue(data as Uint8Array<ArrayBuffer>); controller.close(); } });
  const reader = source.pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > limit) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

// The content of one entry, or null when it is larger than `limit`, uses a method
// other than stored or deflated, or the archive is damaged there.
export async function readZipEntry(bytes: Uint8Array, entry: ZipEntry, limit: number): Promise<Uint8Array | null> {
  if (entry.size > limit || entry.offset + 30 > bytes.length) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(entry.offset, true) !== SIG_LOCAL) return null;
  const start = entry.offset + 30 + view.getUint16(entry.offset + 26, true) + view.getUint16(entry.offset + 28, true);
  const data = bytes.subarray(start, start + entry.compressed);
  if (data.length !== entry.compressed) return null;
  if (entry.method === 0) return data;
  if (entry.method === 8) return inflate(data, limit);
  return null;
}
