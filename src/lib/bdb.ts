// A reader for Berkeley DB Hash files, the format of the rpm database of Red Hat
// 7 and 8, CentOS, Oracle Linux and Amazon Linux 2 (`/var/lib/rpm/Packages`).
// It reads every key and value pair: the pages of the file are scanned in order,
// and a value too big for its page is followed through its overflow pages. No
// library, and the file is untrusted, so every read is bounds checked.
//
// A page starts with a 26 byte header: LSN (8), page number (4), previous page
// (4), next page (4), number of items (2), the offset of the first free byte,
// or for an overflow page the bytes it holds (2), tree level (1) and type (1).
// On a Hash page the items alternate key, value, key, value...; their offsets
// follow the header and the items sit at the end of the page.

const HASH_MAGIC = 0x061561;
const PAGE_HEADER = 26;
// Page types.
const P_OVERFLOW = 7;
const P_HASH_UNSORTED = 2;
const P_HASH = 13;
// Item types, the first byte of an item. The top bit marks a deleted item.
const H_KEYDATA = 1;
const H_OFFPAGE = 3;

interface Layout {
  view: DataView;
  little: boolean;
  pageSize: number;
}

// Hash is the only kind of file read here. null when the bytes are not one.
function layout(bytes: Uint8Array): Layout | null {
  if (bytes.length < 512) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The file is written in the byte order of the machine that made it.
  const little = view.getUint32(12, true) === HASH_MAGIC;
  if (!little && view.getUint32(12, false) !== HASH_MAGIC) return null;
  const pageSize = view.getUint32(20, little);
  if (pageSize < 512 || pageSize > 65536 || (pageSize & (pageSize - 1)) !== 0 || bytes.length < pageSize) return null;
  return { view, little, pageSize };
}

export const isBdbHash = (bytes: Uint8Array): boolean => layout(bytes) !== null;

// A value kept on overflow pages: a chain, each page with the number of the
// next one and the number of bytes it holds.
function overflow(bytes: Uint8Array, { view, little, pageSize }: Layout, first: number, total: number): Uint8Array {
  // A value cannot be larger than the file: a bigger one is a lie, and would ask
  // for memory the file does not justify.
  if (total > bytes.length) throw new Error('Value larger than the file');
  const out = new Uint8Array(total);
  let got = 0;
  let page = first;
  for (let guard = 0; got < total && page; guard++) {
    const start = page * pageSize;
    if (guard > total / 8 + 2 || start + pageSize > bytes.length || bytes[start + 25] !== P_OVERFLOW) throw new Error('Bad overflow chain');
    const take = Math.min(view.getUint16(start + 22, little), total - got, pageSize - PAGE_HEADER);
    out.set(bytes.subarray(start + PAGE_HEADER, start + PAGE_HEADER + take), got);
    got += take;
    page = view.getUint32(start + 16, little);
  }
  if (got < total) throw new Error('Overflow chain ends early');
  return out;
}

// Every key and value pair of the file, in page order. Pages of another kind
// (the metadata page, overflow pages, free pages) are skipped.
export function* bdbHashPairs(bytes: Uint8Array): Generator<[Uint8Array, Uint8Array]> {
  const l = layout(bytes);
  if (!l) throw new Error('Not a Berkeley DB Hash file');
  const { view, little, pageSize } = l;
  for (let page = 1; (page + 1) * pageSize <= bytes.length; page++) {
    const start = page * pageSize;
    const type = bytes[start + 25];
    if (type !== P_HASH && type !== P_HASH_UNSORTED) continue;
    const items = view.getUint16(start + 20, little);
    if (PAGE_HEADER + 2 * items > pageSize) continue;
    const item = (index: number): Uint8Array => {
      const from = view.getUint16(start + PAGE_HEADER + 2 * index, little);
      const to = index === 0 ? pageSize : view.getUint16(start + PAGE_HEADER + 2 * (index - 1), little);
      if (from >= to || to > pageSize || from < PAGE_HEADER + 2 * items) throw new Error('Bad item bounds');
      const kind = bytes[start + from] & 0x7f;
      if (kind === H_KEYDATA) return bytes.subarray(start + from + 1, start + to);
      if (kind === H_OFFPAGE && to - from >= 12) {
        return overflow(bytes, l, view.getUint32(start + from + 4, little), view.getUint32(start + from + 8, little));
      }
      throw new Error('Unsupported item');
    };
    for (let i = 0; i + 1 < items; i += 2) {
      let key: Uint8Array;
      let value: Uint8Array;
      try {
        key = item(i);
        value = item(i + 1);
      } catch {
        // One damaged item does not hide the others.
        continue;
      }
      yield [key, value];
    }
  }
}
