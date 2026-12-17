// The modules a Go program was built from. Since Go 1.18 the linker writes them,
// with the Go version, into a section of the executable (`go version -m` reads it),
// so an image with a Go binary says what is inside it without the source.
// Only ELF files are read: it is what Linux images hold.
import type { Pkg } from './packages';

const SECTION = '.go.buildinfo';
// "\xff Go buildinf:" then the size of a pointer and a flags byte, 32 bytes in all.
const MAGIC = [0xff, 0x20, 0x47, 0x6f, 0x20, 0x62, 0x75, 0x69, 0x6c, 0x64, 0x69, 0x6e, 0x66, 0x3a];
// Flag set when the version and the module list follow the header as strings; before
// Go 1.18 the header held pointers into the data, which cannot be followed without
// mapping the whole executable.
const FLAG_INLINE = 2;
// The module list sits between two 16 byte markers.
const MARKER = 16;
// Go programs are at least a megabyte; the largest executables are a few hundred.
export const MIN_GO_SIZE = 512 << 10;
export const MAX_GO_SIZE = 256 << 20;

const decoder = new TextDecoder();

// Could this file be a Go program? Only its size and permissions are known without
// reading it.
export const mayBeGoProgram = (mode: number, size: number): boolean => (mode & 0o111) !== 0 && size >= MIN_GO_SIZE && size <= MAX_GO_SIZE;

// The file offset and size of the named section of an ELF file, or null.
function findSection(bytes: Uint8Array, name: string): { offset: number; size: number } | null {
  if (bytes.length < 64 || bytes[0] !== 0x7f || bytes[1] !== 0x45 || bytes[2] !== 0x4c || bytes[3] !== 0x46) return null;
  const wide = bytes[4] === 2;
  if (!wide && bytes[4] !== 1) return null;
  const little = bytes[5] === 1;
  if (!little && bytes[5] !== 2) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const word = (at: number): number => (wide ? Number(view.getBigUint64(at, little)) : view.getUint32(at, little));

  const table = word(wide ? 0x28 : 0x20);
  const entry = view.getUint16(wide ? 0x3a : 0x2e, little);
  const count = view.getUint16(wide ? 0x3c : 0x30, little);
  const names = view.getUint16(wide ? 0x3e : 0x32, little);
  if (!Number.isSafeInteger(table) || !count || names >= count || entry < (wide ? 64 : 40) || table + count * entry > bytes.length) return null;

  const header = (index: number) => {
    const at = table + index * entry;
    return { name: view.getUint32(at, little), offset: word(at + (wide ? 0x18 : 0x10)), size: word(at + (wide ? 0x20 : 0x14)) };
  };
  const strings = header(names);
  if (!Number.isSafeInteger(strings.offset) || strings.offset + strings.size > bytes.length) return null;
  const wanted = new TextEncoder().encode(`${name}\0`);
  for (let i = 0; i < count; i++) {
    const section = header(i);
    const at = strings.offset + section.name;
    if (section.name >= strings.size || at + wanted.length > bytes.length) continue;
    if (wanted.every((byte, j) => bytes[at + j] === byte)) {
      return Number.isSafeInteger(section.offset) && section.offset + section.size <= bytes.length ? { offset: section.offset, size: section.size } : null;
    }
  }
  return null;
}

// A string written as its length (an unsigned varint) and then its bytes.
function readString(bytes: Uint8Array, at: number): { text: string; end: number } | null {
  let length = 0;
  let shift = 0;
  let p = at;
  for (;;) {
    if (p >= bytes.length || shift > 28) return null;
    const byte = bytes[p++];
    length += (byte & 0x7f) * 2 ** shift;
    if (byte < 0x80) break;
    shift += 7;
  }
  if (p + length > bytes.length) return null;
  return { text: decoder.decode(bytes.subarray(p, p + length)), end: p + length };
}

// The text of a `go version -m` module list: tab separated lines. `dep` is a
// module the program uses and `=>` says that the module before it was replaced by
// another. `mod` is the program's own module, which has a version only when it was
// built from a tagged release.
export function parseModuleList(text: string): Pkg[] {
  const out: Pkg[] = [];
  let last: Pkg | null = null;
  for (const line of text.split('\n')) {
    const [kind, path, version] = line.split('\t');
    if ((kind === 'dep' || kind === 'mod') && path && version && /^v\d/.test(version)) {
      last = { kind: 'go', name: path, version };
      out.push(last);
    } else if (kind === 'dep' || kind === 'mod') {
      last = null;
    } else if (kind === '=>' && last) {
      // Replaced by a module with a version: that is what was built. A local
      // directory has none, and says nothing about the version.
      if (path && version && /^v\d/.test(version)) {
        last.name = path;
        last.version = version;
      } else {
        out.splice(out.indexOf(last), 1);
      }
      last = null;
    }
  }
  return out;
}

// The packages of a Go program: its modules, and the standard library of the Go
// that built it (advisories name it `stdlib`). Null when the bytes are not an ELF
// file with build information in the form Go 1.18 and later write.
export function readGoModules(bytes: Uint8Array): Pkg[] | null {
  const section = findSection(bytes, SECTION);
  if (!section || section.size < 32) return null;
  const at = section.offset;
  if (!MAGIC.every((byte, i) => bytes[at + i] === byte) || !(bytes[at + 15] & FLAG_INLINE)) return null;

  const version = readString(bytes, at + 32);
  const modules = version && readString(bytes, version.end);
  if (!version || !modules) return null;
  let text = modules.text;
  if (text.length >= 2 * MARKER + 1 && text[text.length - MARKER - 1] === '\n') text = text.slice(MARKER, text.length - MARKER);

  const out = parseModuleList(text);
  // "go1.21.5". A development build ("devel +abc") has no release to check.
  const go = /^go(\d+\.\d+(?:\.\d+)?)$/.exec(version.text);
  if (go) out.unshift({ kind: 'go', name: 'stdlib', version: go[1] });
  return out;
}
