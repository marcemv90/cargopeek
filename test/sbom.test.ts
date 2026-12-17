import { expect, test } from 'vitest';
import type { InstalledPackage } from '../src/lib/inventory';
import { parseOsRelease } from '../src/lib/packages';
import { parseRef } from '../src/lib/ref';
import { cycloneDx, packageUrl, sbomFileName } from '../src/lib/sbom';

const DIGEST = `sha256:${'ab'.repeat(32)}`;
const pkg = (p: Partial<InstalledPackage> & Pick<InstalledPackage, 'kind' | 'name' | 'version'>): InstalledPackage => ({ layer: 0, path: 'var/lib/dpkg/status', ...p });
const debian = parseOsRelease('ID=debian\nVERSION_ID="12"\nPRETTY_NAME="Debian GNU/Linux 12 (bookworm)"');
const azure = parseOsRelease('ID=azurelinux\nVERSION_ID="3.0"\nPRETTY_NAME="Microsoft Azure Linux 3.0"');

test('names a package with its purl, one form for each package manager', () => {
  expect(packageUrl(pkg({ kind: 'deb', name: 'libc6', version: '1:2.36-9+deb12u4', arch: 'amd64' }), debian))
    .toBe('pkg:deb/debian/libc6@1%3A2.36-9%2Bdeb12u4?arch=amd64&distro=debian-12');
  // A distribution the image does not name gets the usual one.
  expect(packageUrl(pkg({ kind: 'deb', name: 'curl', version: '7.88' }), null)).toBe('pkg:deb/debian/curl@7.88');
  expect(packageUrl(pkg({ kind: 'apk', name: 'musl', version: '1.2.4-r2', arch: 'x86_64' }), parseOsRelease('ID=alpine\nVERSION_ID=3.19.1')))
    .toBe('pkg:apk/alpine/musl@1.2.4-r2?arch=x86_64&distro=alpine-3.19.1');
  // An rpm's epoch is a qualifier, not part of the version.
  expect(packageUrl(pkg({ kind: 'rpm', name: 'ca-certificates-shared', version: '1:2.0.0-25.azl3', arch: 'noarch' }), azure))
    .toBe('pkg:rpm/azurelinux/ca-certificates-shared@2.0.0-25.azl3?arch=noarch&distro=azurelinux-3.0&epoch=1');
  expect(packageUrl(pkg({ kind: 'rpm', name: 'bash', version: '5.1.8-4.cm2' }), null)).toBe('pkg:rpm/bash@5.1.8-4.cm2');
  expect(packageUrl(pkg({ kind: 'npm', name: '@babel/core', version: '7.23.0' }), debian)).toBe('pkg:npm/%40babel/core@7.23.0');
  expect(packageUrl(pkg({ kind: 'npm', name: 'express', version: '4.18.2' }), debian)).toBe('pkg:npm/express@4.18.2');
  expect(packageUrl(pkg({ kind: 'pypi', name: 'typing-extensions', version: '4.8.0' }), debian)).toBe('pkg:pypi/typing-extensions@4.8.0');
});

test('a name from the registry cannot break out of its purl', () => {
  const url = packageUrl(pkg({ kind: 'deb', name: 'a b/c?d#e@f', version: '1 2&x=y', arch: 'a&b=c' }), debian);
  expect(url).toBe('pkg:deb/debian/a%20b%2Fc%3Fd%23e%40f@1%202%26x%3Dy?arch=a%26b%3Dc&distro=debian-12');
  expect(url.match(/\?/g)).toHaveLength(1);
  expect(url.match(/#/g)).toBeNull();
});

function sample() {
  return cycloneDx({
    image: parseRef('mcr.microsoft.com/azurelinux/base/core:3.0')!,
    digest: DIGEST,
    platform: 'linux/amd64',
    os: azure,
    packages: [
      pkg({ kind: 'rpm', name: 'zstd-libs', version: '1.5.5-2.azl3', arch: 'x86_64', size: 812616, license: 'BSD-3-Clause AND GPL-2.0-only', source: 'zstd', sourceVersion: '1.5.5-2.azl3', path: 'var/lib/rpm/rpmdb.sqlite', layer: 1 }),
      pkg({ kind: 'npm', name: 'x', version: '1.0.0', path: 'app/node_modules/x/package.json', layer: 2 }),
    ],
    layerDigests: ['sha256:aaa', 'sha256:bbb', 'sha256:ccc'],
    timestamp: '2026-01-01T00:00:00.000Z',
  });
}

test('writes a CycloneDX 1.5 document of the image and what it has installed', () => {
  const bom = sample();
  expect(bom).toMatchObject({ bomFormat: 'CycloneDX', specVersion: '1.5', version: 1 });
  expect(bom.metadata).toMatchObject({
    timestamp: '2026-01-01T00:00:00.000Z',
    component: {
      type: 'container',
      'bom-ref': 'image',
      name: 'mcr.microsoft.com/azurelinux/base/core',
      version: '3.0',
      purl: `pkg:oci/core@sha256%3A${'ab'.repeat(32)}?repository_url=mcr.microsoft.com/azurelinux/base/core&tag=3.0`,
      hashes: [{ alg: 'SHA-256', content: 'ab'.repeat(32) }],
      properties: [{ name: 'cargopeek:platform', value: 'linux/amd64' }],
    },
  });
  expect(bom.components[0]).toEqual({ type: 'operating-system', 'bom-ref': 'os', name: 'azurelinux', version: '3.0', description: 'Microsoft Azure Linux 3.0' });
  expect(bom.components[1]).toEqual({
    type: 'library',
    'bom-ref': 'pkg:rpm/azurelinux/zstd-libs@1.5.5-2.azl3?arch=x86_64&distro=azurelinux-3.0',
    name: 'zstd-libs',
    version: '1.5.5-2.azl3',
    purl: 'pkg:rpm/azurelinux/zstd-libs@1.5.5-2.azl3?arch=x86_64&distro=azurelinux-3.0',
    // Kept as the package writes it: a wrong SPDX identifier would make the file invalid.
    licenses: [{ license: { name: 'BSD-3-Clause AND GPL-2.0-only' } }],
    evidence: { occurrences: [{ location: '/var/lib/rpm/rpmdb.sqlite' }] },
    properties: [
      { name: 'cargopeek:layer', value: 'sha256:bbb' },
      { name: 'cargopeek:installed-size', value: '812616' },
      { name: 'cargopeek:source-package', value: 'zstd' },
      { name: 'cargopeek:source-version', value: '1.5.5-2.azl3' },
    ],
  });
  expect(bom.components[2]).not.toHaveProperty('licenses');
  // It lists what the package databases say, which is not every file of the image.
  expect(bom.compositions).toEqual([{ aggregate: 'incomplete', assemblies: ['image'] }]);
});

test('is the same file for the same image, and has no clock or random part', () => {
  expect(JSON.stringify(sample())).toBe(JSON.stringify(sample()));
  expect(sample()).not.toHaveProperty('serialNumber');
});

test('keeps every reference unique, and leaves out what it does not know', () => {
  const same = pkg({ kind: 'npm', name: 'x', version: '1.0.0' });
  const bom = cycloneDx({
    image: parseRef('ubuntu')!, digest: null, platform: null, os: null, packages: [same, { ...same, path: 'b' }], layerDigests: [], timestamp: 'now',
  });
  const refs = bom.components.map((c) => c['bom-ref']);
  expect(new Set(refs).size).toBe(refs.length);
  // No operating system component without a distribution, no hash or purl without a digest.
  expect(bom.components.every((c) => c.type === 'library')).toBe(true);
  expect(bom.metadata.component).toEqual({ type: 'container', 'bom-ref': 'image', name: 'library/ubuntu', version: 'latest' });
  expect(bom.components[0]).not.toHaveProperty('properties');
});

test('names the download after the image', () => {
  expect(sbomFileName(parseRef('nginx:1.25')!)).toBe('nginx_1.25.cdx.json');
  expect(sbomFileName(parseRef('ghcr.io/astral-sh/uv:0.4.1')!)).toBe('uv_0.4.1.cdx.json');
  expect(sbomFileName(parseRef(`ubuntu@${DIGEST}`)!)).toBe('ubuntu_abababababab.cdx.json');
  expect(sbomFileName({ registry: 'r', repo: 'a/b c', tag: 'x/y', digest: null })).toBe('b-c_x-y.cdx.json');
});
