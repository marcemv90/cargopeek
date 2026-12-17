// The packages of an rpm database. The database keeps one header per installed
// package, as a blob: a count of index entries, the size of the data, the
// entries (tag, type, offset, count) and the data they point to, all big endian.
// The header is the same wherever it is stored, in a SQLite file (Fedora, Red Hat
// 9, Rocky and Alma 9, Azure Linux, Amazon Linux 2023) or a Berkeley DB file (Red
// Hat 7 and 8, CentOS, Oracle Linux, Amazon Linux 2).
//
// The SUSE `Packages.db` (NDB) is not read. Framework-free, so the layer worker and
// the tests share it.
import { bdbHashPairs, isBdbHash } from './bdb';
import type { Pkg } from './packages';
import { isSqlite, sqliteRows } from './sqlite';

const TAG = {
  name: 1000,
  version: 1001,
  release: 1002,
  epoch: 1003,
  size: 1009,
  license: 1014,
  arch: 1022,
  sourceRpm: 1044,
  longSize: 5009,
} as const;

// Data types of a header entry that the tags above use.
const INT32 = 4;
const INT64 = 5;
const STRING = 6;
const I18N_STRING = 9;

// A header is a few kilobytes, or hundreds for a package with many files.
const MAX_ENTRIES = 1 << 20;

export interface RpmHeader {
  name: string;
  version: string;
  release: string;
  epoch?: number;
  arch?: string;
  sourceRpm?: string;
  // Installed size in bytes.
  size?: number;
  license?: string;
}

// The fields of one header blob, or null when the bytes are not a header or lack
// a name, version or release.
export function parseRpmHeader(blob: Uint8Array): RpmHeader | null {
  if (blob.length < 16) return null;
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  const count = view.getUint32(0);
  const dataSize = view.getUint32(4);
  const dataStart = 8 + count * 16;
  if (count === 0 || count > MAX_ENTRIES || dataStart + dataSize > blob.length) return null;

  const wanted = new Set<number>(Object.values(TAG));
  const found = new Map<number, { type: number; offset: number }>();
  for (let i = 0; i < count; i++) {
    const at = 8 + i * 16;
    const tag = view.getUint32(at);
    const offset = view.getUint32(at + 8);
    if (wanted.has(tag) && offset < dataSize) found.set(tag, { type: view.getUint32(at + 4), offset: dataStart + offset });
  }

  const string = (tag: number): string | undefined => {
    const entry = found.get(tag);
    if (!entry || (entry.type !== STRING && entry.type !== I18N_STRING)) return undefined;
    let end = entry.offset;
    while (end < dataStart + dataSize && blob[end] !== 0) end++;
    return new TextDecoder().decode(blob.subarray(entry.offset, end));
  };
  const number = (tag: number): number | undefined => {
    const entry = found.get(tag);
    if (!entry) return undefined;
    if (entry.type === INT32 && entry.offset + 4 <= blob.length) return view.getUint32(entry.offset);
    if (entry.type === INT64 && entry.offset + 8 <= blob.length) return Number(view.getBigUint64(entry.offset));
    return undefined;
  };

  const name = string(TAG.name);
  const version = string(TAG.version);
  const release = string(TAG.release);
  if (!name || !version || !release) return null;
  return {
    name,
    version,
    release,
    epoch: number(TAG.epoch),
    arch: string(TAG.arch),
    sourceRpm: string(TAG.sourceRpm),
    size: number(TAG.longSize) ?? number(TAG.size),
    license: string(TAG.license),
  };
}

// "openssl-3.0.7-24.el9.src.rpm": the source package, its version and release.
const SOURCE_RPM = /^(.+)-([^-]+)-([^-]+)\.(?:no)?src\.rpm$/;

// The package a header describes. The version is `[epoch:]version-release`, as
// `rpm -q --qf %{EVR}` writes it, with a zero epoch left out.
export function rpmPackage(header: RpmHeader): Pkg {
  const pkg: Pkg = {
    kind: 'rpm',
    name: header.name,
    version: `${header.epoch ? `${header.epoch}:` : ''}${header.version}-${header.release}`,
  };
  if (header.arch) pkg.arch = header.arch;
  if (header.size !== undefined) pkg.size = header.size;
  if (header.license) pkg.license = header.license;
  const source = header.sourceRpm ? SOURCE_RPM.exec(header.sourceRpm) : null;
  if (source && source[1] !== header.name) {
    pkg.source = source[1];
    pkg.sourceVersion = `${source[2]}-${source[3]}`;
  }
  return pkg;
}

// What a database file gives. `unsupported` says why a file at an rpm database's
// path gave no packages, as the end of "was not read: ...".
export interface RpmDatabase {
  packages: Pkg[];
  unsupported?: string;
}

// The public keys the package manager has imported are kept as packages too.
// They are not software.
const KEY = 'gpg-pubkey';

function* headers(bytes: Uint8Array): Generator<Uint8Array> {
  if (isSqlite(bytes)) {
    for (const row of sqliteRows(bytes, 'Packages')) if (row[1] instanceof Uint8Array) yield row[1];
  } else {
    for (const [, value] of bdbHashPairs(bytes)) yield value;
  }
}

export function parseRpmDatabase(bytes: Uint8Array): RpmDatabase {
  if (bytes.length >= 4 && String.fromCharCode(...bytes.subarray(0, 4)) === 'RpmP') {
    return { packages: [], unsupported: 'it uses the NDB format of SUSE, which is not supported yet' };
  }
  if (!isSqlite(bytes) && !isBdbHash(bytes)) return { packages: [], unsupported: 'its format is not one cargopeek knows' };
  const packages: Pkg[] = [];
  let damaged = false;
  try {
    for (const blob of headers(bytes)) {
      const header = parseRpmHeader(blob);
      if (header && header.name !== KEY) packages.push(rpmPackage(header));
    }
  } catch {
    // A damaged page ends the list: what was read before it is still true.
    damaged = true;
  }
  return damaged && !packages.length ? { packages, unsupported: 'the file is damaged or is not an rpm database' } : { packages };
}
