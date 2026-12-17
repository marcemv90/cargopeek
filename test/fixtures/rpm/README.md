# rpm database fixtures

Real files, small, read by `test/rpm.test.ts` and `test/packages.test.ts`. Nothing
here is generated at test time.

- `rpmdb-excerpt.sqlite`: four header blobs copied, byte for byte, from the
  `rpmdb.sqlite` of `mcr.microsoft.com/azurelinux/base/core:3.0` (`pcre2`,
  `zstd-libs`, `elfutils-libelf`) and `mcr.microsoft.com/cbl-mariner/base/core:2.0`
  (`ca-certificates-shared`, the one with an epoch), into a new SQLite file with the
  table rpm uses (`CREATE TABLE 'Packages' (hnum INTEGER PRIMARY KEY AUTOINCREMENT,
  blob BLOB NOT NULL)`). It has no index tables, so `rpm` itself refuses it: it is
  only for the reader.
- `Packages-512-le`, `Packages-1024-be`: Berkeley DB 5.3 Hash files written by
  `db5.3_load -T -t hash -c db_pagesize=<n> -c db_lorder=<1234|4321>` from the first
  three headers above, a tiny header made by hand (`tiny 1.0-1 noarch`, small enough to
  sit inside a page) and a `gpg-pubkey` one. `rpm 4.18 --define '_db_backend bdb_ro' -qa`
  reads both and lists the same packages. 512 and 1024 byte pages make every real header
  an overflow value; the byte orders cover both magic numbers.

The whole databases the headers came from (79 and 69 packages) were also compared
with `rpm -qa --qf` field by field: name, epoch, version, release, architecture, size,
license and source package were identical.
