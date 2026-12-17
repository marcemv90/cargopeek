import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test } from 'vitest';
import { indexLayerStream } from '../src/lib/indexer';
import { buildInventory, listPackages } from '../src/lib/inventory';
import {
  osEcosystem, parseApkInstalled, parseDpkgStatus, parseNpmManifest, parseOsRelease, parsePythonInfo, pythonSource, sourceKind,
} from '../src/lib/packages';
import type { PackageSource } from '../src/lib/packages';
import type { IndexResult } from '../src/lib/protocol';
import type { TarEntry } from '../src/lib/tar';

const DPKG = `Package: libssl3
Status: install ok installed
Priority: optional
Section: libs
Architecture: amd64
Installed-Size: 5440
Source: openssl (3.0.11-1~deb12u2)
Version: 3.0.11-1~deb12u2+b1
Description: Secure Sockets Layer toolkit - shared libraries
 This package is part of the OpenSSL project.

Package: openssl
Status: install ok installed
Source: openssl
Version: 3.0.11-1~deb12u2

Package: bash
Status: install ok installed
Version: 5.2.15-2+b2

Package: oldpkg
Status: deinstall ok config-files
Version: 1.0

Package: halfway
Status: install ok half-installed
Version: 2.0
`;

test('reads installed dpkg packages with their source', () => {
  const packages = parseDpkgStatus(DPKG);
  expect(packages.map((p) => p.name)).toEqual(['libssl3', 'openssl', 'bash']);
  // The source version is the one in brackets, and the binary has its own.
  // The architecture, and the installed size that dpkg counts in KiB, in bytes.
  expect(packages[0]).toEqual({
    kind: 'deb', name: 'libssl3', version: '3.0.11-1~deb12u2+b1', source: 'openssl', sourceVersion: '3.0.11-1~deb12u2', arch: 'amd64', size: 5440 * 1024,
  });
  // A source named like the package adds nothing, but its version is kept.
  expect(packages[1]).toEqual({ kind: 'deb', name: 'openssl', version: '3.0.11-1~deb12u2', sourceVersion: '3.0.11-1~deb12u2' });
  expect(packages[2]).toEqual({ kind: 'deb', name: 'bash', version: '5.2.15-2+b2' });
});

test('reads the one-package files of distroless images', () => {
  // status.d files have no Status line.
  expect(parseDpkgStatus('Package: base-files\nVersion: 12.4+deb12u5\nArchitecture: amd64\n')).toEqual([
    { kind: 'deb', name: 'base-files', version: '12.4+deb12u5', arch: 'amd64' },
  ]);
  expect(parseDpkgStatus('')).toEqual([]);
});

test('reads the apk database with origins', () => {
  const text = 'C:Q1abc\nP:libssl3\nV:3.1.4-r5\nA:x86_64\nI:5242880\nL:Apache-2.0\no:openssl\n\nP:busybox\nV:1.36.1-r15\no:busybox\n\nP:noversion\n\nP:musl\nV:1.2.4_git20230717-r4\no:musl';
  expect(parseApkInstalled(text)).toEqual([
    { kind: 'apk', name: 'libssl3', version: '3.1.4-r5', source: 'openssl', arch: 'x86_64', size: 5242880, license: 'Apache-2.0' },
    { kind: 'apk', name: 'busybox', version: '1.36.1-r15' },
    { kind: 'apk', name: 'musl', version: '1.2.4_git20230717-r4' },
  ]);
});

test('names Python packages from their metadata directory', () => {
  expect(parsePythonInfo('usr/lib/python3.12/site-packages/Jinja2-3.1.2.dist-info')).toEqual({ kind: 'pypi', name: 'jinja2', version: '3.1.2' });
  expect(parsePythonInfo('x/site-packages/typing_extensions-4.8.0.dist-info')).toMatchObject({ name: 'typing-extensions', version: '4.8.0' });
  expect(parsePythonInfo('x/dist-packages/foo-bar-1.0-py3.9.egg-info')).toMatchObject({ name: 'foo-bar', version: '1.0' });
  expect(parsePythonInfo('x/site-packages/zope.interface-6.1.dist-info')).toMatchObject({ name: 'zope-interface', version: '6.1' });
  expect(parsePythonInfo('x/site-packages/broken.dist-info')).toBeNull();

  const dir = 'opt/venv/lib/python3.11/site-packages/requests-2.31.0.dist-info';
  expect(pythonSource(`${dir}/METADATA`)).toBe(dir);
  expect(pythonSource(dir)).toBe(dir);
  expect(pythonSource('opt/venv/lib/python3.11/site-packages/requests/__init__.py')).toBeNull();
  expect(pythonSource('usr/share/doc/foo-1.0.dist-info/x')).toBeNull();
});

test('reads npm manifests', () => {
  expect(parseNpmManifest('{"name":"@scope/pkg","version":"1.2.3","main":"x.js"}')).toEqual({ kind: 'npm', name: '@scope/pkg', version: '1.2.3' });
  // The license is a string, or the old object form.
  expect(parseNpmManifest('{"name":"a","version":"1.0.0","license":"MIT"}')).toMatchObject({ license: 'MIT' });
  expect(parseNpmManifest('{"name":"a","version":"1.0.0","license":{"type":"ISC","url":"x"}}')).toMatchObject({ license: 'ISC' });
  expect(parseNpmManifest('{"name":"a","version":"1.0.0","license":42}')?.license).toBeUndefined();
  expect(parseNpmManifest('{"name":"x"}')).toBeNull();
  expect(parseNpmManifest('{"name":"x","version":3}')).toBeNull();
  expect(parseNpmManifest('not json')).toBeNull();
  expect(parseNpmManifest('null')).toBeNull();
});

test('picks the files to read', () => {
  expect(sourceKind('var/lib/dpkg/status')).toBe('dpkg');
  expect(sourceKind('var/lib/dpkg/status.d/base-files')).toBe('dpkg');
  expect(sourceKind('var/lib/dpkg/status.d/base-files.md5sums')).toBeNull();
  expect(sourceKind('lib/apk/db/installed')).toBe('apk');
  expect(sourceKind('etc/os-release')).toBe('os-release');
  expect(sourceKind('usr/lib/os-release')).toBe('os-release');
  expect(sourceKind('app/node_modules/express/package.json')).toBe('npm');
  expect(sourceKind('app/node_modules/@babel/core/package.json')).toBe('npm');
  expect(sourceKind('var/lib/rpm/rpmdb.sqlite')).toBe('rpm');
  expect(sourceKind('usr/lib/sysimage/rpm/rpmdb.sqlite')).toBe('rpm');
  expect(sourceKind('var/lib/rpm/Packages')).toBe('rpm');
  expect(sourceKind('var/lib/rpm/Packages.db')).toBe('rpm');
  expect(sourceKind('var/lib/rpm/Name')).toBeNull();
  expect(sourceKind('var/lib/rpm/rpmdb.sqlite-wal')).toBeNull();
  expect(sourceKind('app/node_modules/express/lib/package.json')).toBeNull();
  expect(sourceKind('app/node_modules/.bin/package.json')).toBeNull();
  expect(sourceKind('app/package.json')).toBeNull();
});

test('maps os-release to an OSV ecosystem', () => {
  const eco = (text: string) => osEcosystem(parseOsRelease(text));
  expect(eco('ID=debian\nVERSION_ID="12"\nPRETTY_NAME="Debian GNU/Linux 12 (bookworm)"')).toBe('Debian:12');
  expect(eco('ID=ubuntu\nVERSION_ID="22.04"\nVERSION="22.04.3 LTS (Jammy Jellyfish)"')).toBe('Ubuntu:22.04:LTS');
  expect(eco('ID=ubuntu\nVERSION_ID="23.10"\nVERSION="23.10 (Mantic Minotaur)"')).toBe('Ubuntu:23.10');
  expect(eco('ID=alpine\nVERSION_ID=3.19.1')).toBe('Alpine:v3.19');
  expect(eco('ID=debian\nPRETTY_NAME="Debian GNU/Linux trixie/sid"')).toBeNull();
  expect(eco('ID="rhel"\nVERSION_ID="9.3"')).toBeNull();
  expect(eco('ID="almalinux"\nVERSION_ID="9.3"')).toBe('AlmaLinux:9');
  expect(eco('ID="rocky"\nVERSION_ID="8.9"')).toBe('Rocky Linux:8');
  expect(eco('ID=azurelinux\nVERSION_ID="3.0"')).toBe('Azure Linux:3');
  expect(eco('ID=mariner\nVERSION_ID="2.0"')).toBe('Azure Linux:2');
  expect(eco('ID=fedora\nVERSION_ID=40')).toBeNull();
  expect(eco('ID="amzn"\nVERSION_ID="2023"')).toBeNull();
  expect(parseOsRelease('PRETTY_NAME="Alpine Linux v3.19"\nID=alpine\n# note\n')).toMatchObject({ id: 'alpine', name: 'Alpine Linux v3.19' });
});

const entry = (path: string, type: TarEntry['type'] = 'file'): TarEntry =>
  ({ path, type, size: 1, mode: 0o644, mtime: 0, uid: 0, gid: 0, uname: '', gname: '', link: '' });
const layer = (entries: string[], packages: PackageSource[] = [], osRelease: string | null = null): IndexResult =>
  ({ entries: entries.map((p) => entry(p)), passwd: null, group: null, osRelease, packages, secrets: [] });
const deb = (name: string, version: string, source?: string, sourceVersion?: string) => ({ kind: 'deb' as const, name, version, source, sourceVersion });
const DEBIAN_12 = 'ID=debian\nVERSION_ID="12"\nPRETTY_NAME="Debian GNU/Linux 12 (bookworm)"';

test('groups OS packages by source and remembers the first layer', () => {
  const inventory = buildInventory([
    layer(['var/lib/dpkg/status'], [{ path: 'var/lib/dpkg/status', packages: [deb('libssl3', '3.0.11-1', 'openssl', '3.0.11-1'), deb('bash', '5.2')] }], DEBIAN_12),
    layer(['var/lib/dpkg/status'], [{
      path: 'var/lib/dpkg/status',
      packages: [deb('libssl3', '3.0.11-1', 'openssl', '3.0.11-1'), deb('openssl', '3.0.11-1', undefined, '3.0.11-1'), deb('bash', '5.2'), deb('curl', '7.88')],
    }]),
  ]);
  expect(inventory.os).toBe('Debian GNU/Linux 12 (bookworm)');
  expect(inventory.ecosystem).toBe('Debian:12');
  expect(inventory.total).toBe(4);
  expect(inventory.components).toEqual([
    { ecosystem: 'Debian:12', kind: 'deb', name: 'bash', version: '5.2', packages: [], layer: 0 },
    { ecosystem: 'Debian:12', kind: 'deb', name: 'curl', version: '7.88', packages: [], layer: 1 },
    { ecosystem: 'Debian:12', kind: 'deb', name: 'openssl', version: '3.0.11-1', packages: ['libssl3'], layer: 0 },
  ]);
  expect(inventory.skipped).toEqual([]);
});

test('an upgrade replaces the old version, and a whiteout removes a package file', () => {
  const py = (name: string, version: string): PackageSource => ({ path: `site-packages/${name}-${version}.dist-info`, packages: [{ kind: 'pypi', name, version }] });
  const inventory = buildInventory([
    layer([], [py('flask', '2.0'), py('click', '8.0'), { path: 'var/lib/dpkg/status.d/tzdata', packages: [deb('tzdata', '2023c')] }], DEBIAN_12),
    // pip upgrades flask, so the old directory is deleted and a new one written.
    layer(['site-packages/.wh.flask-2.0.dist-info', 'var/lib/dpkg/status.d/.wh.tzdata'], [py('flask', '3.0')]),
  ]);
  expect(inventory.components.map((c) => `${c.name}@${c.version}`)).toEqual(['click@8.0', 'flask@3.0']);
  expect(inventory.total).toBe(2);
  expect(inventory.components.find((c) => c.name === 'flask')?.layer).toBe(1);
});

test('an opaque directory hides what lower layers wrote below it', () => {
  const npm = (path: string, name: string): PackageSource => ({ path, packages: [{ kind: 'npm', name, version: '1.0.0' }] });
  const inventory = buildInventory([
    layer([], [npm('app/node_modules/a/package.json', 'a'), npm('other/node_modules/b/package.json', 'b')]),
    layer(['app/node_modules/.wh..wh..opq'], [npm('app/node_modules/c/package.json', 'c')]),
  ]);
  expect(inventory.components.map((c) => c.name)).toEqual(['b', 'c']);
});

test('the same package in two places counts once, with the earliest layer', () => {
  const npm = (path: string): PackageSource => ({ path, packages: [{ kind: 'npm', name: 'x', version: '1.0.0' }] });
  const inventory = buildInventory([layer([], [npm('a/node_modules/x/package.json')]), layer([], [npm('b/node_modules/x/package.json')])]);
  expect(inventory.components).toEqual([{ ecosystem: 'npm', kind: 'npm', name: 'x', version: '1.0.0', packages: [], layer: 0 }]);
  expect(inventory.total).toBe(1);
});

test('says what it could not check', () => {
  const rhel = buildInventory([layer([], [{ path: 'var/lib/dpkg/status', packages: [deb('a', '1')] }], 'ID=rhel\nVERSION_ID="9.3"\nPRETTY_NAME="Red Hat Enterprise Linux 9.3"')]);
  expect(rhel.components).toEqual([]);
  expect(rhel.skipped).toHaveLength(1);
  expect(rhel.skipped[0]).toContain('Red Hat Enterprise Linux 9.3');

  const unknown = buildInventory([layer([], [{ path: 'var/lib/dpkg/status', packages: [deb('a', '1')] }])]);
  expect(unknown.skipped[0]).toContain('does not say which release');

  // Language packages need no release.
  const python = buildInventory([layer([], [{ path: 'site-packages/x-1.dist-info', packages: [{ kind: 'pypi', name: 'x', version: '1' }] }])]);
  expect(python.components).toHaveLength(1);
  expect(python.skipped).toEqual([]);
});

const rpm = (name: string, version: string, source?: string, sourceVersion?: string) => ({ kind: 'rpm' as const, name, version, source, sourceVersion });
const RPM_DB = 'var/lib/rpm/rpmdb.sqlite';

test('checks the rpm packages of the distributions OSV covers, by the name each one uses', () => {
  const alma = buildInventory([layer([], [{ path: RPM_DB, packages: [rpm('openssl-libs', '1:3.0.7-24.el9', 'openssl', '3.0.7-24.el9'), rpm('bash', '5.1.8-6.el9_1')] }], 'ID="almalinux"\nVERSION_ID="9.3"\nPRETTY_NAME="AlmaLinux 9.3"')]);
  // AlmaLinux and Rocky write the installed rpm, with its epoch, not the source.
  expect(alma.ecosystem).toBe('AlmaLinux:9');
  expect(alma.components.map((c) => `${c.ecosystem} ${c.name}@${c.version}`)).toEqual([
    'AlmaLinux:9 bash@5.1.8-6.el9_1',
    'AlmaLinux:9 openssl-libs@1:3.0.7-24.el9',
  ]);
  expect(alma.skipped).toEqual([]);

  const rocky = buildInventory([layer([], [{ path: RPM_DB, packages: [rpm('zlib', '1.2.11-40.el9', 'zlib', '1.2.11-40.el9')] }], 'ID="rocky"\nVERSION_ID="9.2"')]);
  expect(rocky.components.map((c) => c.ecosystem)).toEqual(['Rocky Linux:9']);

  // Azure Linux writes the source package, with its version and release only.
  const azure = buildInventory([layer([], [{
    path: RPM_DB,
    packages: [
      rpm('zstd-libs', '1.5.5-2.azl3', 'zstd', '1.5.5-2.azl3'),
      rpm('zstd', '1.5.5-2.azl3', 'zstd', '1.5.5-2.azl3'),
      rpm('ca-certificates-shared', '1:2.0.0-25.azl3', 'ca-certificates', '2.0.0-25.azl3'),
      rpm('curl', '1:8.8.0-1.azl3'),
    ],
  }], 'ID=azurelinux\nVERSION_ID="3.0"\nPRETTY_NAME="Microsoft Azure Linux 3.0"')]);
  expect(azure.components.map((c) => `${c.ecosystem} ${c.name}@${c.version} ${c.packages.join(',')}`)).toEqual([
    'Azure Linux:3 ca-certificates@2.0.0-25 ca-certificates-shared',
    'Azure Linux:3 curl@8.8.0-1 ',
    'Azure Linux:3 zstd@1.5.5-2 zstd-libs',
  ]);
  // Mariner is Azure Linux 2, and its release tag is `.cm2`.
  const mariner = buildInventory([layer([], [{ path: RPM_DB, packages: [rpm('bash', '5.1.8-4.cm2')] }], 'ID=mariner\nVERSION_ID="2.0"')]);
  expect(mariner.components.map((c) => `${c.ecosystem} ${c.name}@${c.version}`)).toEqual(['Azure Linux:2 bash@5.1.8-4']);
});

test('says which rpm packages are not checked, and which database it could not read', () => {
  const fedora = buildInventory([layer([], [{ path: RPM_DB, packages: [rpm('bash', '5.2-1.fc40')] }], 'ID=fedora\nVERSION_ID=40\nPRETTY_NAME="Fedora Linux 40"')]);
  expect(fedora.components).toEqual([]);
  expect(fedora.total).toBe(1);
  expect(fedora.skipped).toEqual(['rpm packages of Fedora Linux 40 are not checked: OSV has no advisories cargopeek can match for this release.']);

  const suse = buildInventory([layer([], [{ path: 'var/lib/rpm/Packages.db', packages: [], unsupported: 'it uses the NDB format of SUSE, which is not supported yet' }], 'ID=opensuse-leap\nVERSION_ID="15.5"')]);
  expect(suse.total).toBe(0);
  expect(suse.skipped).toEqual(['The rpm database /var/lib/rpm/Packages.db was not read: it uses the NDB format of SUSE, which is not supported yet.']);
});

test('a later layer that rewrites the rpm database replaces the list', () => {
  const inventory = buildInventory([
    layer([], [{ path: RPM_DB, packages: [rpm('openssl-libs', '3.0.7-1.el9'), rpm('bash', '5.1-1.el9')] }], 'ID=almalinux\nVERSION_ID="9.2"'),
    layer([], [{ path: RPM_DB, packages: [rpm('openssl-libs', '3.0.7-24.el9'), rpm('bash', '5.1-1.el9')] }]),
  ]);
  expect(inventory.components.map((c) => `${c.name}@${c.version} layer ${c.layer}`)).toEqual(['bash@5.1-1.el9 layer 0', 'openssl-libs@3.0.7-24.el9 layer 1']);
});

test('lists what is installed, with the layer and the file each package comes from', () => {
  const list = listPackages([
    layer([], [{ path: 'var/lib/dpkg/status', packages: [{ ...deb('libc6', '2.36-9'), arch: 'amd64', size: 1000 }, { ...deb('libc6', '2.36-9'), arch: 'i386' }, deb('old', '1')] }], DEBIAN_12),
    layer(['var/lib/dpkg/status.d/.wh.nothing'], [
      { path: 'var/lib/dpkg/status', packages: [{ ...deb('libc6', '2.36-9'), arch: 'amd64', size: 1000 }, { ...deb('libc6', '2.36-9'), arch: 'i386' }, deb('curl', '7.88')] },
      { path: 'app/node_modules/x/package.json', packages: [{ kind: 'npm', name: 'x', version: '1.0.0', license: 'MIT' }] },
      { path: 'app/node_modules/y/node_modules/x/package.json', packages: [{ kind: 'npm', name: 'x', version: '1.0.0' }] },
    ]),
  ]);
  expect(list.os).toMatchObject({ id: 'debian', versionId: '12' });
  expect(list.notices).toEqual([]);
  expect(list.packages.map((p) => `${p.kind}:${p.name}@${p.version}${p.arch ? `:${p.arch}` : ''} layer ${p.layer} ${p.path}`)).toEqual([
    'deb:curl@7.88 layer 1 var/lib/dpkg/status',
    'deb:libc6@2.36-9:amd64 layer 0 var/lib/dpkg/status',
    'deb:libc6@2.36-9:i386 layer 0 var/lib/dpkg/status',
    'npm:x@1.0.0 layer 1 app/node_modules/x/package.json',
  ]);
  expect(list.packages[1]).toMatchObject({ size: 1000 });
  expect(list.packages[3]).toMatchObject({ license: 'MIT' });
});

// Real tar files from the system tar, through the same reader the worker uses.
test('indexes a layer: packages, os-release and accounts', async () => {
  const root = mkdtempSync(join(tmpdir(), 'layer-'));
  const put = (path: string, content: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  put('var/lib/dpkg/status', DPKG);
  put('usr/lib/os-release', DEBIAN_12);
  mkdirSync(join(root, 'etc'));
  symlinkSync('../usr/lib/os-release', join(root, 'etc/os-release'));
  put('etc/passwd', 'root:x:0:0:root:/root:/bin/bash\n');
  put('app/node_modules/express/package.json', '{"name":"express","version":"4.18.2"}');
  put('app/node_modules/express/lib/package.json', '{"name":"inner","version":"9.9.9"}');
  put('opt/venv/lib/python3.11/site-packages/requests-2.31.0.dist-info/METADATA', 'Name: requests');
  put('opt/venv/lib/python3.11/site-packages/requests-2.31.0.dist-info/RECORD', '');
  const tar = execFileSync('tar', ['--format=posix', '-C', root, '-cf', '-', '.']);

  const result = await indexLayerStream(new Blob([tar]).stream());
  expect(result.passwd).toContain('root:x:0:0');
  // /etc/os-release is a link here, so the file under /usr/lib is the one read.
  expect(result.osRelease).toContain('ID=debian');
  const bySource = Object.fromEntries(result.packages.map((s) => [s.path, s.packages.map((p) => `${p.name}@${p.version}`)]));
  expect(bySource).toEqual({
    'var/lib/dpkg/status': ['libssl3@3.0.11-1~deb12u2+b1', 'openssl@3.0.11-1~deb12u2', 'bash@5.2.15-2+b2'],
    'app/node_modules/express/package.json': ['express@4.18.2'],
    'opt/venv/lib/python3.11/site-packages/requests-2.31.0.dist-info': ['requests@2.31.0'],
  });
});

test('indexes the rpm databases of a layer, whichever way the distribution stores them', async () => {
  const root = mkdtempSync(join(tmpdir(), 'layer-'));
  const fixtures = join(__dirname, 'fixtures/rpm');
  mkdirSync(join(root, 'var/lib/rpm'), { recursive: true });
  copyFileSync(join(fixtures, 'rpmdb-excerpt.sqlite'), join(root, 'var/lib/rpm/rpmdb.sqlite'));
  mkdirSync(join(root, 'usr/lib/sysimage/rpm'), { recursive: true });
  copyFileSync(join(fixtures, 'Packages-512-le'), join(root, 'usr/lib/sysimage/rpm/Packages'));
  // The marker SUSE's NDB file starts with, and a name that is not a database.
  writeFileSync(join(root, 'usr/lib/sysimage/rpm/Packages.db'), Buffer.concat([Buffer.from('RpmP'), Buffer.alloc(100)]));
  writeFileSync(join(root, 'var/lib/rpm/Name'), 'not read');
  const tar = execFileSync('tar', ['--format=posix', '-C', root, '-cf', '-', '.']);

  const result = await indexLayerStream(new Blob([tar]).stream());
  const bySource = Object.fromEntries(result.packages.map((s) => [s.path, s]));
  expect(Object.keys(bySource).sort()).toEqual(['usr/lib/sysimage/rpm/Packages', 'usr/lib/sysimage/rpm/Packages.db', 'var/lib/rpm/rpmdb.sqlite']);
  expect(bySource['var/lib/rpm/rpmdb.sqlite'].packages.map((p) => p.name)).toEqual(['pcre2', 'zstd-libs', 'elfutils-libelf', 'ca-certificates-shared']);
  expect(bySource['var/lib/rpm/rpmdb.sqlite'].packages[3]).toMatchObject({ version: '1:2.0.0-25.cm2', source: 'ca-certificates' });
  expect(bySource['usr/lib/sysimage/rpm/Packages'].packages.map((p) => p.name).sort()).toEqual(['elfutils-libelf', 'pcre2', 'tiny', 'zstd-libs']);
  expect(bySource['usr/lib/sysimage/rpm/Packages.db']).toMatchObject({ packages: [], unsupported: expect.stringContaining('NDB') });
});
