// A reader for the one thing the rpm database needs from a SQLite file: the rows
// of a table. It walks the b-tree of the table (interior pages down to the
// leaves, overflow pages for a value larger than a page) and decodes each record.
// No SQL, no WebAssembly (the CSP forbids it) and no dependency. The file is
// untrusted: every read is bounds checked and a loop in the pages is refused.
//
// File format: https://www.sqlite.org/fileformat2.html

const MAGIC = 'SQLite format 3\0';
const HEADER = 100;
// A page is visited once, so this only bounds a file that lies about its depth.
const MAX_DEPTH = 40;

export function isSqlite(bytes: Uint8Array): boolean {
  if (bytes.length < HEADER) return false;
  for (let i = 0; i < MAGIC.length; i++) if (bytes[i] !== MAGIC.charCodeAt(i)) return false;
  return true;
}

export type SqliteValue = null | number | bigint | string | Uint8Array;

class Database {
  private readonly view: DataView;
  readonly pageSize: number;
  // Bytes of a page that hold the b-tree: the rest is reserved by an extension.
  private readonly usable: number;
  private readonly decoder: TextDecoder;

  constructor(private readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const size = this.view.getUint16(16);
    this.pageSize = size === 1 ? 65536 : size;
    if (this.pageSize < 512 || (this.pageSize & (this.pageSize - 1)) !== 0) throw new Error('Not a SQLite page size');
    this.usable = this.pageSize - this.view.getUint8(20);
    const encoding = this.view.getUint32(56);
    this.decoder = new TextDecoder(encoding === 2 ? 'utf-16le' : encoding === 3 ? 'utf-16be' : 'utf-8');
  }

  private u16(at: number): number { return this.view.getUint16(at); }
  private u32(at: number): number { return this.view.getUint32(at); }

  // 1 to 9 bytes, seven bits each, the ninth byte all eight.
  private varint(at: number): [number, number] {
    let value = 0;
    for (let i = 0; i < 8; i++) {
      const byte = this.view.getUint8(at + i);
      value = value * 128 + (byte & 0x7f);
      if (!(byte & 0x80)) return [value, at + i + 1];
    }
    return [value * 256 + this.view.getUint8(at + 8), at + 9];
  }

  private pageStart(page: number): number {
    const start = (page - 1) * this.pageSize;
    if (page < 1 || start + this.pageSize > this.bytes.length) throw new Error(`Page ${page} is outside the file`);
    return start;
  }

  // The payload of a table cell: the part on the page, then the overflow pages.
  private payload(at: number, size: number): Uint8Array {
    // A cell cannot be larger than the file: a bigger one is a lie, and would ask
    // for memory the file does not justify.
    if (size > this.bytes.length) throw new Error('Cell larger than the file');
    const maxLocal = this.usable - 35;
    if (size <= maxLocal) {
      if (at + size > this.bytes.length) throw new Error('Cell runs past the file');
      return this.bytes.subarray(at, at + size);
    }
    const minLocal = Math.floor(((this.usable - 12) * 32) / 255) - 23;
    const spill = minLocal + ((size - minLocal) % (this.usable - 4));
    const local = spill <= maxLocal ? spill : minLocal;
    const out = new Uint8Array(size);
    out.set(this.bytes.subarray(at, at + local));
    let got = local;
    let next = this.u32(at + local);
    for (let guard = 0; got < size && next && guard <= size / (this.usable - 4) + 1; guard++) {
      const start = this.pageStart(next);
      const take = Math.min(this.usable - 4, size - got);
      out.set(this.bytes.subarray(start + 4, start + 4 + take), got);
      got += take;
      next = this.u32(start);
    }
    if (got < size) throw new Error('Overflow chain ends early');
    return out;
  }

  // A record: its header lists the type of each column, then come the values.
  record(payload: Uint8Array): SqliteValue[] {
    const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
    const varint = (at: number): [number, number] => {
      let value = 0;
      for (let i = 0; i < 8; i++) {
        const byte = view.getUint8(at + i);
        value = value * 128 + (byte & 0x7f);
        if (!(byte & 0x80)) return [value, at + i + 1];
      }
      return [value * 256 + view.getUint8(at + 8), at + 9];
    };
    const [headerSize, first] = varint(0);
    const types: number[] = [];
    for (let at = first; at < headerSize;) {
      const [type, next] = varint(at);
      types.push(type);
      at = next;
    }
    const out: SqliteValue[] = [];
    let at = headerSize;
    for (const type of types) {
      if (type === 0) out.push(null);
      else if (type === 8) out.push(0);
      else if (type === 9) out.push(1);
      else if (type >= 1 && type <= 6) {
        const width = [0, 1, 2, 3, 4, 6, 8][type];
        let value = 0n;
        for (let i = 0; i < width; i++) value = (value << 8n) | BigInt(view.getUint8(at + i));
        const bits = BigInt(width * 8);
        if (value >> (bits - 1n)) value -= 1n << bits;
        out.push(value >= BigInt(Number.MIN_SAFE_INTEGER) && value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : value);
        at += width;
      } else if (type === 7) {
        out.push(view.getFloat64(at));
        at += 8;
      } else if (type >= 12) {
        const length = (type - (type % 2 ? 13 : 12)) / 2;
        if (at + length > payload.length) throw new Error('Value runs past the record');
        const raw = payload.subarray(at, at + length);
        out.push(type % 2 ? this.decoder.decode(raw) : raw);
        at += length;
      } else {
        throw new Error(`Unknown column type ${type}`);
      }
    }
    return out;
  }

  // The records of the table whose b-tree starts at `root`.
  *rows(root: number): Generator<SqliteValue[]> {
    const seen = new Set<number>();
    const walk = function* (this: Database, page: number, depth: number): Generator<SqliteValue[]> {
      if (depth > MAX_DEPTH || seen.has(page)) throw new Error('The pages of the table loop');
      seen.add(page);
      const start = this.pageStart(page);
      const header = page === 1 ? start + HEADER : start;
      const type = this.view.getUint8(header);
      const cells = this.u16(header + 3);
      if (type === 13) {
        for (let i = 0; i < cells; i++) {
          const cell = start + this.u16(header + 8 + 2 * i);
          const [size, afterSize] = this.varint(cell);
          const [, afterRowid] = this.varint(afterSize);
          yield this.record(this.payload(afterRowid, size));
        }
      } else if (type === 5) {
        for (let i = 0; i < cells; i++) yield* walk.call(this, this.u32(start + this.u16(header + 12 + 2 * i)), depth + 1);
        yield* walk.call(this, this.u32(header + 8), depth + 1);
      } else {
        throw new Error(`Page ${page} is not a table page`);
      }
    };
    yield* walk.call(this, root, 0);
  }

  // The root page of a table, from the schema table on page 1.
  root(table: string): number | null {
    for (const [type, name, , root] of this.rows(1)) {
      if (type === 'table' && name === table && typeof root === 'number') return root;
    }
    return null;
  }
}

// The rows of one table, each as its list of columns. Nothing when the table is
// not there. A column declared INTEGER PRIMARY KEY is the row id, which a record
// leaves out: it reads as null.
export function* sqliteRows(bytes: Uint8Array, table: string): Generator<SqliteValue[]> {
  if (!isSqlite(bytes)) throw new Error('Not a SQLite database');
  const db = new Database(bytes);
  const root = db.root(table);
  if (root === null) throw new Error(`The database has no table ${table}`);
  yield* db.rows(root);
}
