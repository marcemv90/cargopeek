import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { bdbHashPairs, isBdbHash } from '../src/lib/bdb';
import { parseRpmDatabase, parseRpmHeader, rpmPackage } from '../src/lib/rpm';
import type { RpmHeader } from '../src/lib/rpm';
import { isSqlite, sqliteRows } from '../src/lib/sqlite';

// SQLite from Node itself writes the files here: a real engine, so the pages, the
// overflow chains and the interior b-tree pages are the ones a real database has.
const sqlite = await import('node:sqlite').catch(() => null);

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/rpm/${name}`, import.meta.url)));

// The fixtures are real. `rpmdb-excerpt.sqlite` holds four headers copied from the
// rpmdb.sqlite of mcr.microsoft.com/azurelinux/base/core:3.0 (pcre2, zstd-libs,
// elfutils-libelf) and cbl-mariner/base/core:2.0 (ca-certificates-shared) in a new
// file with the table rpm uses. `Packages-*` were written by db5.3_load (Berkeley DB
// 5.3, Hash) from three of the same headers, a tiny one and a gpg-pubkey, in 512 byte
// pages little endian and 1024 byte pages big endian; `rpm -qa` reads them.
const PCRE2 = { name: 'pcre2', version: '10.48-1.azl3', arch: 'x86_64', size: 0, license: 'BSD' };
const ZSTD = {
  name: 'zstd-libs', version: '1.5.5-2.azl3', arch: 'x86_64', size: 812616, license: 'BSD-3-Clause AND GPL-2.0-only',
  source: 'zstd', sourceVersion: '1.5.5-2.azl3',
};
const ELFUTILS = {
  name: 'elfutils-libelf', version: '0.189-6.azl3', arch: 'x86_64', size: 111959, license: 'GPLv2+ OR LGPLv3+',
  source: 'elfutils', sourceVersion: '0.189-6.azl3',
};
const CA_CERTIFICATES = {
  name: 'ca-certificates-shared', version: '1:2.0.0-25.cm2', arch: 'noarch', size: 149531, license: 'MPLv2.0',
  source: 'ca-certificates', sourceVersion: '2.0.0-25.cm2',
};
const TINY = { name: 'tiny', version: '1.0-1', arch: 'noarch' };

// A header blob, as rpm writes it: the number of entries, the size of the data, the
// entries (tag, type, offset, count) and the data, all big endian.
type Value = { type: 6; text: string } | { type: 9; text: string } | { type: 4; number: number } | { type: 5; number: number } | { type: 7; length: number };
function header(entries: [number, Value][]): Uint8Array {
  const data: number[] = [];
  const table: { tag: number; type: number; offset: number; count: number }[] = [];
  const align = (to: number) => { while (data.length % to) data.push(0); };
  for (const [tag, value] of entries) {
    if (value.type === 4) align(4);
    if (value.type === 5) align(8);
    const offset = data.length;
    if (value.type === 6 || value.type === 9) data.push(...new TextEncoder().encode(value.text), 0);
    else if (value.type === 4) data.push(...new Uint8Array(new Uint32Array([value.number]).buffer).reverse());
    else if (value.type === 5) data.push(...new Uint8Array(new BigUint64Array([BigInt(value.number)]).buffer).reverse());
    else for (let i = 0; i < value.length; i++) data.push(i & 0xff);
    table.push({ tag, type: value.type, offset, count: value.type === 7 ? value.length : 1 });
  }
  const blob = new Uint8Array(8 + table.length * 16 + data.length);
  const view = new DataView(blob.buffer);
  view.setUint32(0, table.length);
  view.setUint32(4, data.length);
  table.forEach((e, i) => {
    view.setUint32(8 + i * 16, e.tag);
    view.setUint32(12 + i * 16, e.type);
    view.setUint32(16 + i * 16, e.offset);
    view.setUint32(20 + i * 16, e.count);
  });
  blob.set(data, 8 + table.length * 16);
  return blob;
}
const str = (text: string): Value => ({ type: 6, text });

function fields(h: { name: string; version: string; release: string; epoch?: number; arch?: string; sourceRpm?: string; padding?: number }) {
  const entries: [number, Value][] = [[1000, str(h.name)], [1001, str(h.version)], [1002, str(h.release)]];
  if (h.epoch !== undefined) entries.push([1003, { type: 4, number: h.epoch }]);
  if (h.arch) entries.push([1022, str(h.arch)]);
  if (h.sourceRpm) entries.push([1044, str(h.sourceRpm)]);
  // The file lists of a big package: tags the reader does not use, as a long blob.
  if (h.padding) entries.push([5000, { type: 7, length: h.padding }]);
  return header(entries);
}

describe('rpm header', () => {
  test('reads the name, version, release, epoch, architecture, size, license and source', () => {
    const blob = header([
      [1000, str('openssl-libs')],
      [1001, str('3.0.7')],
      [1002, str('24.el9')],
      [1003, { type: 4, number: 1 }],
      [1009, { type: 4, number: 7000 }],
      [1014, { type: 9, text: 'ASL 2.0' }],
      [1022, str('x86_64')],
      [1044, str('openssl-3.0.7-24.el9.src.rpm')],
    ]);
    expect(parseRpmHeader(blob)).toEqual({
      name: 'openssl-libs', version: '3.0.7', release: '24.el9', epoch: 1, arch: 'x86_64', size: 7000, license: 'ASL 2.0',
      sourceRpm: 'openssl-3.0.7-24.el9.src.rpm',
    });
  });

  test('prefers the 64 bit size, which a package over 4 GB needs', () => {
    const blob = header([
      [1000, str('big')], [1001, str('1')], [1002, str('1')],
      [1009, { type: 4, number: 5 }],
      [5009, { type: 5, number: 6_000_000_000 }],
    ]);
    expect(parseRpmHeader(blob)?.size).toBe(6_000_000_000);
  });

  test('is not a header when it lacks a name, version or release, or lies about its size', () => {
    expect(parseRpmHeader(header([[1000, str('a')], [1001, str('1')]]))).toBeNull();
    expect(parseRpmHeader(header([[1001, str('1')], [1002, str('1')]]))).toBeNull();
    expect(parseRpmHeader(new Uint8Array(8))).toBeNull();
    expect(parseRpmHeader(new Uint8Array(64))).toBeNull();
    const whole = fields({ name: 'a', version: '1', release: '1' });
    expect(parseRpmHeader(whole.subarray(0, whole.length - 4))).toBeNull();
    const lies = whole.slice();
    new DataView(lies.buffer).setUint32(0, 0xffffffff);
    expect(parseRpmHeader(lies)).toBeNull();
  });

  test('ignores a value that points outside the data', () => {
    const blob = fields({ name: 'a', version: '1', release: '1', arch: 'noarch' });
    // The architecture entry is the fourth: point its offset past the data.
    new DataView(blob.buffer).setUint32(8 + 3 * 16 + 8, 0x00ffffff);
    expect(parseRpmHeader(blob)).toMatchObject({ name: 'a', arch: undefined });
  });

  test('builds the package: epoch in the version, source only when it has another name', () => {
    const base: RpmHeader = { name: 'libssl', version: '3.0', release: '1.el9' };
    expect(rpmPackage(base)).toEqual({ kind: 'rpm', name: 'libssl', version: '3.0-1.el9' });
    // A zero epoch is the same as none.
    expect(rpmPackage({ ...base, epoch: 0 }).version).toBe('3.0-1.el9');
    expect(rpmPackage({ ...base, epoch: 2 }).version).toBe('2:3.0-1.el9');
    expect(rpmPackage({ ...base, sourceRpm: 'openssl-3.0-1.el9.src.rpm' })).toMatchObject({ source: 'openssl', sourceVersion: '3.0-1.el9' });
    expect(rpmPackage({ ...base, sourceRpm: 'libssl-3.0-1.el9.src.rpm' }).source).toBeUndefined();
    expect(rpmPackage({ ...base, sourceRpm: 'openssl-3.0-1.el9.nosrc.rpm' }).source).toBe('openssl');
    // A source name with dashes and digits.
    expect(rpmPackage({ ...base, sourceRpm: 'python-3.11-cffi-1.15-2.el9.src.rpm' })).toMatchObject({ source: 'python-3.11-cffi', sourceVersion: '1.15-2.el9' });
    expect(rpmPackage({ ...base, sourceRpm: '(none)' }).source).toBeUndefined();
  });
});

describe('real rpm databases', () => {
  const names = (db: { packages: { name: string }[] }) => db.packages.map((p) => p.name);

  test('reads the SQLite database an rpm 4.16 and later writes', () => {
    const bytes = fixture('rpmdb-excerpt.sqlite');
    expect(isSqlite(bytes)).toBe(true);
    const db = parseRpmDatabase(bytes);
    expect(db.unsupported).toBeUndefined();
    expect(db.packages).toEqual([
      { kind: 'rpm', ...PCRE2 },
      { kind: 'rpm', ...ZSTD },
      { kind: 'rpm', ...ELFUTILS },
      { kind: 'rpm', ...CA_CERTIFICATES },
    ]);
  });

  test.each([['Packages-512-le'], ['Packages-1024-be']])('reads the Berkeley DB database %s', (file) => {
    const bytes = fixture(file);
    expect(isBdbHash(bytes)).toBe(true);
    expect(isSqlite(bytes)).toBe(false);
    const db = parseRpmDatabase(bytes);
    expect(db.unsupported).toBeUndefined();
    // The public key the fixture holds is not software, and the order is the file's.
    expect(names(db).sort()).toEqual(['elfutils-libelf', 'pcre2', 'tiny', 'zstd-libs']);
    const by = Object.fromEntries(db.packages.map((p) => [p.name, p]));
    expect(by.pcre2).toEqual({ kind: 'rpm', ...PCRE2 });
    expect(by['zstd-libs']).toEqual({ kind: 'rpm', ...ZSTD });
    expect(by['elfutils-libelf']).toEqual({ kind: 'rpm', ...ELFUTILS });
    expect(by.tiny).toEqual({ kind: 'rpm', ...TINY });
  });

  test('gives the same packages from the two storages', () => {
    const sql = parseRpmDatabase(fixture('rpmdb-excerpt.sqlite')).packages.filter((p) => p.name !== 'ca-certificates-shared');
    const bdb = parseRpmDatabase(fixture('Packages-512-le')).packages.filter((p) => p.name !== 'tiny');
    expect(bdb.sort((a, b) => a.name.localeCompare(b.name))).toEqual(sql.sort((a, b) => a.name.localeCompare(b.name)));
  });

  test('does not read the SUSE format, and says so', () => {
    const ndb = new Uint8Array(4096);
    ndb.set(new TextEncoder().encode('RpmP'));
    const db = parseRpmDatabase(ndb);
    expect(db.packages).toEqual([]);
    expect(db.unsupported).toContain('NDB');
  });

  test('says when it is not a format it knows', () => {
    expect(parseRpmDatabase(new Uint8Array(0)).unsupported).toContain('not one cargopeek knows');
    expect(parseRpmDatabase(new TextEncoder().encode('just some text\n'.repeat(50))).unsupported).toContain('not one cargopeek knows');
  });

  test('says when the file is damaged and gave nothing, and keeps what it read before', () => {
    const bytes = fixture('rpmdb-excerpt.sqlite');
    // Page 1 alone: the table's pages are not there.
    const first = parseRpmDatabase(bytes.subarray(0, 4096));
    expect(first.packages).toEqual([]);
    expect(first.unsupported).toContain('damaged');
    // The leaves are written one after the other: cut in the last half, the first
    // packages are still there.
    const cut = parseRpmDatabase(bytes.subarray(0, 30 * 1024));
    expect(cut.packages.length).toBeLessThan(4);
    if (cut.packages.length === 0) expect(cut.unsupported).toContain('damaged');
  });
});

// A seeded generator, so a failure repeats.
function random(seed: number) {
  let state = seed;
  return () => (state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
}

describe('damaged files', () => {
  // Every byte of the file is a place a damaged or hostile image could lie. The
  // reader must finish, without throwing, with whatever it could read.
  test.each(['rpmdb-excerpt.sqlite', 'Packages-512-le', 'Packages-1024-be'])('%s: flipped bytes never throw or hang', (file) => {
    const original = fixture(file);
    const rnd = random(7);
    const started = Date.now();
    for (let round = 0; round < 300; round++) {
      const bytes = original.slice();
      const flips = 1 + Math.floor(rnd() * 12);
      for (let i = 0; i < flips; i++) {
        // Half the flips land in the first pages, which hold the structure.
        const at = Math.floor(rnd() * (rnd() < 0.5 ? Math.min(bytes.length, 2048) : bytes.length));
        bytes[at] = Math.floor(rnd() * 256);
      }
      const db = parseRpmDatabase(bytes);
      expect(Array.isArray(db.packages)).toBe(true);
    }
    expect(Date.now() - started).toBeLessThan(20_000);
  });

  test('a value that claims to be larger than the file is skipped', () => {
    // The first overflow reference of the 512 byte file: change its length to 4 GB.
    const bytes = fixture('Packages-512-le').slice();
    const view = new DataView(bytes.buffer);
    let patched = 0;
    for (let page = 1; page * 512 < bytes.length; page++) {
      const base = page * 512;
      const type = bytes[base + 25];
      const entries = view.getUint16(base + 20, true);
      if (type !== 13 && type !== 2) continue;
      for (let i = 0; i < entries; i++) {
        const at = base + view.getUint16(base + 26 + i * 2, true);
        if (bytes[at] === 3) {
          view.setUint32(at + 8, 0xfffffff0, true);
          patched++;
        }
      }
    }
    expect(patched).toBeGreaterThan(0);
    const db = parseRpmDatabase(bytes);
    expect(db.packages.length).toBeLessThan(4);
    expect([...bdbHashPairs(bytes)].length).toBeGreaterThanOrEqual(0);
  });

  test('a loop of overflow pages ends', () => {
    const bytes = fixture('Packages-512-le').slice();
    const view = new DataView(bytes.buffer);
    // Make every overflow page its own successor.
    for (let page = 1; page * 512 < bytes.length; page++) {
      if (bytes[page * 512 + 25] === 7) view.setUint32(page * 512 + 16, page, true);
    }
    expect(() => parseRpmDatabase(bytes)).not.toThrow();
  });
});

describe.skipIf(!sqlite)('SQLite files written by SQLite', () => {
  // A file on disk, closed, then read back: what an image layer would carry.
  function onDisk(setup: (db: InstanceType<NonNullable<typeof sqlite>['DatabaseSync']>) => void): Uint8Array {
    const dir = mkdtempSync(join(tmpdir(), 'rpmdb-'));
    try {
      const db = new sqlite!.DatabaseSync(join(dir, 'rpmdb.sqlite'));
      setup(db);
      db.close();
      return new Uint8Array(readFileSync(join(dir, 'rpmdb.sqlite')));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  function database(pageSize: number, rows: Uint8Array[], extra = true): Uint8Array {
    return onDisk((db) => {
      db.exec(`PRAGMA page_size = ${pageSize}`);
      // The tables rpm keeps next to Packages, so the one asked for is not page 2.
      if (extra) db.exec("CREATE TABLE 'Name' (key TEXT NOT NULL, hnum INTEGER NOT NULL, idx INTEGER NOT NULL)");
      db.exec("CREATE TABLE 'Packages' (hnum INTEGER PRIMARY KEY AUTOINCREMENT, blob BLOB NOT NULL)");
      if (extra) db.exec('CREATE INDEX NameIdx ON Name (key)');
      const insert = db.prepare('INSERT INTO Packages (blob) VALUES (?)');
      const name = extra ? db.prepare('INSERT INTO Name (key, hnum, idx) VALUES (?, ?, 0)') : null;
      rows.forEach((blob, i) => {
        insert.run(blob);
        name?.run(`pkg-${i}`, i + 1);
      });
    });
  }

  // Sizes that stay in a cell, fill a page and fill chains of overflow pages.
  const SIZES = [40, 300, 1500, 4000, 9000, 30_000, 90_000];

  test.each([512, 1024, 4096, 16384, 65536])('reads every row at page size %i, small and with overflow', (pageSize) => {
    const rnd = random(pageSize);
    const rows: Uint8Array[] = [];
    for (let i = 0; i < 120; i++) {
      rows.push(fields({ name: `pkg-${i}`, version: `${i}.0`, release: '1', epoch: i % 7 === 0 ? 1 : undefined, arch: 'x86_64', padding: SIZES[Math.floor(rnd() * SIZES.length)] }));
    }
    const bytes = database(pageSize, rows);
    expect(isSqlite(bytes)).toBe(true);
    const read = [...sqliteRows(bytes, 'Packages')];
    expect(read).toHaveLength(120);
    // The blob is the second column; the first, hnum, is stored as NULL.
    read.forEach((row, i) => expect(row[1]).toEqual(rows[i]));
    const db = parseRpmDatabase(bytes);
    expect(db.packages.map((p) => p.name)).toEqual(rows.map((_, i) => `pkg-${i}`));
    expect(db.packages[7].version).toBe('1:7.0-1');
    expect(db.packages[8].version).toBe('8.0-1');
  });

  test('reads a database with one row, and an empty one', () => {
    expect(parseRpmDatabase(database(4096, [fields({ name: 'one', version: '1', release: '1' })])).packages).toHaveLength(1);
    const empty = parseRpmDatabase(database(4096, []));
    expect(empty.packages).toEqual([]);
    expect(empty.unsupported).toBeUndefined();
  });

  test('skips the public keys', () => {
    const db = parseRpmDatabase(database(4096, [
      fields({ name: 'gpg-pubkey', version: '3e1ba8d5', release: '5f1a2d3c' }),
      fields({ name: 'bash', version: '5.1', release: '1', arch: 'x86_64' }),
    ], false));
    expect(db.packages.map((p) => p.name)).toEqual(['bash']);
  });

  test('a file without the table is damaged', () => {
    const bytes = onDisk((db) => db.exec('CREATE TABLE other (a TEXT)'));
    expect(parseRpmDatabase(bytes).unsupported).toContain('damaged');
  });
});
