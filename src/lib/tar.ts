// Streaming tar reader (ustar, PAX and GNU long names).
const decoder = new TextDecoder();

export type EntryType = 'file' | 'hardlink' | 'symlink' | 'char' | 'block' | 'dir' | 'fifo';

// Who owns an entry. The names are only present when the tar writer set them;
// layers built by Docker usually carry the numeric ids alone.
export interface Owner {
  uid: number;
  gid: number;
  uname: string;
  gname: string;
}

export interface TarEntry extends Owner {
  path: string;
  type: EntryType;
  size: number;
  mode: number;
  mtime: number;
  link: string;
  // Short digest of the content, only set by the layer indexer for the files
  // worth comparing between two images (see `wantsHash`).
  hash?: string;
}

class ByteReader {
  reader: ReadableStreamDefaultReader<Uint8Array>;
  buffer: Uint8Array = new Uint8Array(0);

  constructor(stream: ReadableStream<Uint8Array>) {
    this.reader = stream.getReader();
  }
  async fill(): Promise<boolean> {
    const { value, done } = await this.reader.read();
    if (done) return false;
    this.buffer = value;
    return true;
  }
  async read(length: number): Promise<Uint8Array | null> {
    const out = new Uint8Array(length);
    let offset = 0;
    while (offset < length) {
      if (!this.buffer.length && !(await this.fill())) return offset ? out.subarray(0, offset) : null;
      const take = Math.min(length - offset, this.buffer.length);
      out.set(this.buffer.subarray(0, take), offset);
      this.buffer = this.buffer.subarray(take);
      offset += take;
    }
    return out;
  }
  async skip(length: number): Promise<void> {
    while (length > 0) {
      if (!this.buffer.length && !(await this.fill())) throw new Error('Truncated layer');
      const take = Math.min(length, this.buffer.length);
      this.buffer = this.buffer.subarray(take);
      length -= take;
    }
  }
}

function text(block: Uint8Array, start: number, length: number): string {
  const slice = block.subarray(start, start + length);
  const end = slice.indexOf(0);
  return decoder.decode(end === -1 ? slice : slice.subarray(0, end));
}

function number(block: Uint8Array, start: number, length: number): number {
  if (block[start] & 0x80) {
    let value = block[start] & 0x7f;
    for (let i = start + 1; i < start + length; i++) value = value * 256 + block[i];
    return value;
  }
  return parseInt(text(block, start, length).trim() || '0', 8);
}

export function parsePax(bytes: Uint8Array): Record<string, string> {
  const out: Record<string, string> = {};
  let offset = 0;
  while (offset < bytes.length) {
    const space = bytes.indexOf(32, offset);
    if (space === -1) break;
    const length = Number(decoder.decode(bytes.subarray(offset, space)));
    if (!length) break;
    const record = decoder.decode(bytes.subarray(space + 1, offset + length - 1));
    const eq = record.indexOf('=');
    out[record.slice(0, eq)] = record.slice(eq + 1);
    offset += length;
  }
  return out;
}

const TYPES: Record<string, EntryType> = { '0': 'file', '\0': 'file', '7': 'file', '1': 'hardlink', '2': 'symlink', '3': 'char', '4': 'block', '5': 'dir', '6': 'fifo' };

export const normalizePath = (path: string): string => path.split('/').filter((p) => p && p !== '.' && p !== '..').join('/');

// Calls onEntry(entry, readContent). Returning false from onEntry stops early.
export async function readTar(
  stream: ReadableStream<Uint8Array>,
  onEntry: (entry: TarEntry, readContent: () => Promise<Uint8Array>) => unknown,
): Promise<void> {
  const reader = new ByteReader(stream);
  // A layer repeats the same few names thousands of times.
  const names = new Map<string, string>();
  const intern = (name: string): string => {
    const known = names.get(name);
    if (known !== undefined) return known;
    names.set(name, name);
    return name;
  };
  let pax: Record<string, string> = {};
  let longName: string | null = null;
  let longLink: string | null = null;
  for (;;) {
    const header = await reader.read(512);
    if (!header || header.length < 512 || header.every((b) => b === 0)) break;
    const flag = String.fromCharCode(header[156]);
    let size = number(header, 124, 12);
    const padding = (n: number) => (512 - (n % 512)) % 512;

    if (flag === 'x' || flag === 'g' || flag === 'L' || flag === 'K') {
      const data = await reader.read(size);
      if (!data) throw new Error('Truncated layer');
      await reader.skip(padding(size));
      if (flag === 'x') pax = parsePax(data);
      else if (flag === 'L') longName = text(data, 0, data.length);
      else if (flag === 'K') longLink = text(data, 0, data.length);
      continue;
    }

    if (pax.size !== undefined) size = Number(pax.size);
    const ustar = text(header, 257, 5) === 'ustar';
    const prefix = ustar ? text(header, 345, 155) : '';
    const name = pax.path ?? longName ?? (prefix ? `${prefix}/${text(header, 0, 100)}` : text(header, 0, 100));
    const entry: TarEntry = {
      path: normalizePath(name),
      type: TYPES[flag] || 'file',
      size: flag === '5' || flag === '2' || flag === '1' ? 0 : size,
      mode: number(header, 100, 8),
      mtime: number(header, 136, 12),
      uid: pax.uid !== undefined ? Number(pax.uid) : number(header, 108, 8),
      gid: pax.gid !== undefined ? Number(pax.gid) : number(header, 116, 8),
      uname: intern(pax.uname ?? (ustar ? text(header, 265, 32) : '')),
      gname: intern(pax.gname ?? (ustar ? text(header, 297, 32) : '')),
      link: pax.linkpath ?? longLink ?? text(header, 157, 100),
    };
    pax = {};
    longName = longLink = null;

    let consumed = false;
    const readContent = async () => {
      consumed = true;
      return (await reader.read(size)) || new Uint8Array(0);
    };
    if (entry.path && (await onEntry(entry, readContent)) === false) break;
    if (!consumed) await reader.skip(size);
    await reader.skip(padding(size));
  }
  await reader.reader.cancel().catch(() => {});
}
