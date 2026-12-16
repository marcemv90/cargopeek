import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test } from 'vitest';
import { indexLayerStream } from '../src/lib/indexer';
import { buildInventory } from '../src/lib/inventory';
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
  expect(packages[0]).toEqual({ kind: 'deb', name: 'libssl3', version: '3.0.11-1~deb12u2+b1', source: 'openssl', sourceVersion: '3.0.11-1~deb12u2' });
  // A source named like the package adds nothing, but its version is kept.
  expect(packages[1]).toEqual({ kind: 'deb', name: 'openssl', version: '3.0.11-1~deb12u2', sourceVersion: '3.0.11-1~deb12u2' });
  expect(packages[2]).toEqual({ kind: 'deb', name: 'bash', version: '5.2.15-2+b2' });
});

test('reads the one-package files of distroless images', () => {
  // status.d files have no Status line.
  expect(parseDpkgStatus('Package: base-files\nVersion: 12.4+deb12u5\nArchitecture: amd64\n')).toEqual([
    { kind: 'deb', name: 'base-files', version: '12.4+deb12u5' },
  ]);
  expect(parseDpkgStatus('')).toEqual([]);
});

test('reads the apk database with origins', () => {
  const text = 'C:Q1abc\nP:libssl3\nV:3.1.4-r5\nA:x86_64\no:openssl\n\nP:busybox\nV:1.36.1-r15\no:busybox\n\nP:noversion\n\nP:musl\nV:1.2.4_git20230717-r4\no:musl';
  expect(parseApkInstalled(text)).toEqual([
    { kind: 'apk', name: 'libssl3', version: '3.1.4-r5', source: 'openssl' },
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
  const rhel = buildInventory([layer(['var/lib/rpm/rpmdb.sqlite'], [{ path: 'var/lib/dpkg/status', packages: [deb('a', '1')] }], 'ID=rhel\nVERSION_ID="9.3"\nPRETTY_NAME="Red Hat Enterprise Linux 9.3"')]);
  expect(rhel.components).toEqual([]);
  expect(rhel.skipped).toHaveLength(2);
  expect(rhel.skipped[0]).toContain('Red Hat Enterprise Linux 9.3');
  expect(rhel.skipped[1]).toContain('rpm');

  const unknown = buildInventory([layer([], [{ path: 'var/lib/dpkg/status', packages: [deb('a', '1')] }])]);
  expect(unknown.skipped[0]).toContain('does not say which release');

  // Language packages need no release.
  const python = buildInventory([layer([], [{ path: 'site-packages/x-1.dist-info', packages: [{ kind: 'pypi', name: 'x', version: '1' }] }])]);
  expect(python.components).toHaveLength(1);
  expect(python.skipped).toEqual([]);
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
