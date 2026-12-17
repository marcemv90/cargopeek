import { expect, test } from 'vitest';
import type { InstalledPackage } from '../src/lib/inventory';
import { parseOsRelease } from '../src/lib/packages';
import { comparePackages, packageHints, packageLine } from '../src/lib/pkgdiff';

const p = (kind: InstalledPackage['kind'], name: string, version: string, extra: Partial<InstalledPackage> = {}): InstalledPackage =>
  ({ kind, name, version, layer: 0, path: 'x', ...extra });
const deb = (name: string, version: string, extra: Partial<InstalledPackage> = {}) => p('deb', name, version, { arch: 'amd64', ...extra });

test('tells added, removed, upgraded and downgraded packages apart, by name', () => {
  const diff = comparePackages(
    [deb('libc6', '2.36-9+deb12u3'), deb('bash', '5.2-1'), deb('old', '1.0'), deb('pinned', '2.0'), deb('zlib1g', '1:1.2.13-1')],
    [deb('libc6', '2.36-9+deb12u4'), deb('bash', '5.2-1'), deb('new', '0.5'), deb('pinned', '1.9'), deb('zlib1g', '1:1.2.13-1')],
  );
  expect(diff.changes.map((c) => `${c.name} ${c.status} ${c.before.join()} -> ${c.after.join()}`)).toEqual([
    'libc6 upgraded 2.36-9+deb12u3 -> 2.36-9+deb12u4',
    'new added  -> 0.5',
    'old removed 1.0 -> ',
    'pinned downgraded 2.0 -> 1.9',
  ]);
  expect(diff.same).toBe(2);
  expect(diff.total).toEqual([5, 5]);
});

test('orders versions the way each package manager does', () => {
  const status = (kind: InstalledPackage['kind'], a: string, b: string) => comparePackages([p(kind, 'x', a)], [p(kind, 'x', b)]).changes[0].status;
  // Not the same as comparing the text: 10 is above 9, and ~ is below the release.
  expect(status('deb', '1.9-1', '1.10-1')).toBe('upgraded');
  expect(status('deb', '1.0-1', '1.0~rc1-1')).toBe('downgraded');
  expect(status('deb', '1:1.0-1', '2.0-1')).toBe('downgraded');
  expect(status('apk', '3.19.1-r0', '3.19.10-r0')).toBe('upgraded');
  expect(status('apk', '1.2.4-r2', '1.2.4_rc1-r0')).toBe('downgraded');
  expect(status('rpm', '1:2.0.0-25.cm2', '2.0.0-26.cm2')).toBe('downgraded');
  expect(status('rpm', '5.1.8-4.el9', '5.1.8-10.el9')).toBe('upgraded');
  expect(status('pypi', '2.31.0', '2.32.0rc1')).toBe('upgraded');
  expect(status('pypi', '1.0', '1.0.dev1')).toBe('downgraded');
  expect(status('npm', '4.18.2', '4.19.0')).toBe('upgraded');
  expect(status('npm', '1.0.0', '1.0.0-beta.2')).toBe('downgraded');
  // Written differently, ordered the same: not an upgrade.
  expect(status('rpm', '1.01-1', '1.1-1')).toBe('changed');
});

test('a package is its name and its architecture', () => {
  const diff = comparePackages(
    [deb('libc6', '2.36-9'), deb('libc6', '2.36-9', { arch: 'i386' })],
    [deb('libc6', '2.36-10')],
  );
  expect(diff.changes.map((c) => `${c.name}:${c.arch} ${c.status}`)).toEqual(['libc6:amd64 upgraded', 'libc6:i386 removed']);
});

test('a package at several versions in one image is a change, with the versions of each side', () => {
  const diff = comparePackages(
    [p('npm', 'semver', '5.7.2'), p('npm', 'semver', '7.5.4'), p('npm', 'same', '1.0.0'), p('npm', 'same', '2.0.0')],
    [p('npm', 'semver', '7.5.4'), p('npm', 'same', '1.0.0'), p('npm', 'same', '2.0.0')],
  );
  expect(diff.changes).toHaveLength(1);
  expect(diff.changes[0]).toMatchObject({ name: 'semver', status: 'changed', before: ['5.7.2', '7.5.4'], after: ['7.5.4'], inline: null });
  expect(diff.same).toBe(1);
  // Two sides, one version each, and the other still there: also a change.
  const grown = comparePackages([p('npm', 'x', '1.0.0')], [p('npm', 'x', '1.0.0'), p('npm', 'x', '2.0.0')]);
  expect(grown.changes[0]).toMatchObject({ status: 'changed', before: ['1.0.0'], after: ['1.0.0', '2.0.0'] });
});

test('marks what changed inside a version, and keeps the size and license of each side', () => {
  const diff = comparePackages(
    [deb('openssl', '3.0.11-1~deb12u2', { size: 1000, license: 'Apache-2.0' })],
    [deb('openssl', '3.0.15-1~deb12u1', { size: 1500 })],
  );
  const [change] = diff.changes;
  expect(change).toMatchObject({ beforeSize: 1000, afterSize: 1500, license: 'Apache-2.0' });
  expect(change.inline?.before.filter((s) => s.changed).map((s) => s.text)).toEqual(['11', 'deb12u2']);
  expect(change.inline?.after.filter((s) => s.changed).map((s) => s.text)).toEqual(['15', 'deb12u1']);
  expect(diff.size).toEqual([1000, 1500]);
  // An added package has no size before.
  expect(comparePackages([], [deb('a', '1', { size: 5 })]).changes[0]).toMatchObject({ beforeSize: undefined, afterSize: 5 });
});

test('two empty images, or the same one, differ in nothing', () => {
  expect(comparePackages([], [])).toEqual({ changes: [], same: 0, total: [0, 0], size: [0, 0] });
  const list = [deb('a', '1'), deb('b', '2')];
  expect(comparePackages(list, list)).toMatchObject({ changes: [], same: 2 });
});

const debian12 = parseOsRelease('ID=debian\nVERSION_ID="12"\nPRETTY_NAME="Debian GNU/Linux 12 (bookworm)"');
const debian13 = parseOsRelease('ID=debian\nVERSION_ID="13"\nPRETTY_NAME="Debian GNU/Linux 13 (trixie)"');
const alpine = parseOsRelease('ID=alpine\nVERSION_ID=3.19.1\nPRETTY_NAME="Alpine Linux v3.19"');
const ubuntuA = parseOsRelease('ID=ubuntu\nVERSION_ID="22.04"\nPRETTY_NAME="Ubuntu 22.04.3 LTS"');
const ubuntuB = parseOsRelease('ID=ubuntu\nVERSION_ID="22.04"\nPRETTY_NAME="Ubuntu 22.04.4 LTS"');

test('warns about a downgrade and tells about a removal', () => {
  const diff = comparePackages([deb('pinned', '2.0'), deb('old', '1.0')], [deb('pinned', '1.9')]);
  const hints = packageHints(diff, debian12, debian12);
  expect(hints).toEqual([
    {
      severity: 'warning', section: 'packages', title: 'pinned went to an older version',
      detail: 'The new image carries an older version than the old one did. Check that it is on purpose.',
      diff: { before: 'pinned:amd64 2.0', after: 'pinned:amd64 1.9' },
    },
    {
      severity: 'info', section: 'packages', title: 'old was removed',
      detail: 'Whatever calls them (the entrypoint, a script, a healthcheck) will fail.',
      diff: { before: 'old:amd64 1.0', after: '' },
    },
  ]);
});

test('says nothing when only upgrades and additions happened', () => {
  const diff = comparePackages([deb('a', '1.0')], [deb('a', '1.1'), deb('b', '1')]);
  expect(packageHints(diff, debian12, debian12)).toEqual([]);
});

test('says when the base distribution changed, and how much it matters', () => {
  const none = comparePackages([], []);
  expect(packageHints(none, debian12, debian13)).toMatchObject([{ severity: 'warning', title: 'The base distribution changed', diff: { before: 'Debian GNU/Linux 12 (bookworm)', after: 'Debian GNU/Linux 13 (trixie)' } }]);
  expect(packageHints(none, debian12, alpine)).toMatchObject([{ severity: 'warning' }]);
  expect(packageHints(none, ubuntuA, ubuntuB)).toMatchObject([{ severity: 'info', title: 'The base distribution was updated' }]);
  expect(packageHints(none, ubuntuA, ubuntuA)).toEqual([]);
  expect(packageHints(none, null, debian12)).toEqual([]);
});

test('lists a few packages in a hint and says how many more there are', () => {
  const gone = Array.from({ length: 40 }, (_, i) => deb(`pkg${String(i).padStart(2, '0')}`, '1'));
  const [hint] = packageHints(comparePackages(gone, []), debian12, debian12);
  expect(hint.title).toBe('40 packages were removed');
  expect(hint.diff?.before.split('\n')).toHaveLength(15);
  expect(hint.detail).toContain('Showing 15 of 40');
});

test('writes a package as a line', () => {
  expect(packageLine({ name: 'libc6', arch: 'amd64' }, '2.36-9')).toBe('libc6:amd64 2.36-9');
  expect(packageLine({ name: 'express' }, '4.18.2')).toBe('express 4.18.2');
});
