// What changed in the installed packages of two images: added, removed, upgraded,
// downgraded, and the plain-words hints a person should read before moving to the
// new tag. Framework-free.
import { inlineDiff } from './diff';
import type { InlineDiff } from './diff';
import type { InstalledPackage } from './inventory';
import type { OsRelease, PackageKind } from './packages';
import type { Hint } from './tagdiff';
import { compareApk, compareDeb, compareGem, compareMaven, comparePep440, compareRpm, compareSemver } from './versions';

export type PackageStatus = 'added' | 'removed' | 'upgraded' | 'downgraded' | 'changed';

export interface PackageChange {
  key: string;
  kind: PackageKind;
  name: string;
  arch?: string;
  status: PackageStatus;
  // The versions each side has. Usually one; an npm package can sit at two versions
  // in two folders, and then the change is `changed` and the lists say how.
  before: string[];
  after: string[];
  // The installed size each side reports, when it does: the sum of its versions.
  beforeSize?: number;
  afterSize?: number;
  license?: string;
  // What changed inside the version, when each side has one and they share a word.
  inline: InlineDiff | null;
}

export interface PackageDiff {
  changes: PackageChange[];
  // Packages that have exactly the same versions in both images.
  same: number;
  // How many packages each image has.
  total: [number, number];
  // The installed size of the packages that report one, in each image.
  size: [number, number];
}

const COMPARE: Record<PackageKind, (a: string, b: string) => number> = {
  deb: compareDeb,
  apk: compareApk,
  rpm: compareRpm,
  pypi: comparePep440,
  npm: compareSemver,
  maven: compareMaven,
  go: compareSemver,
  gem: compareGem,
  composer: compareSemver,
  nuget: compareSemver,
};

// A package is its type, name and architecture: libc6 for amd64 and for i386 are two.
const keyOf = (p: InstalledPackage) => `${p.kind}\0${p.name}\0${p.arch ?? ''}`;

function group(packages: readonly InstalledPackage[]): Map<string, InstalledPackage[]> {
  const out = new Map<string, InstalledPackage[]>();
  for (const p of packages) {
    const list = out.get(keyOf(p));
    if (list) list.push(p);
    else out.set(keyOf(p), [p]);
  }
  return out;
}

const versionsOf = (list: readonly InstalledPackage[]): string[] => [...new Set(list.map((p) => p.version))];

function sizeOf(list: readonly InstalledPackage[]): number | undefined {
  const sizes = list.map((p) => p.size).filter((s): s is number => s !== undefined);
  return sizes.length ? sizes.reduce((a, b) => a + b, 0) : undefined;
}

const total = (packages: readonly InstalledPackage[]) => packages.reduce((sum, p) => sum + (p.size ?? 0), 0);

export function comparePackages(before: readonly InstalledPackage[], after: readonly InstalledPackage[]): PackageDiff {
  const left = group(before);
  const right = group(after);
  const changes: PackageChange[] = [];
  let same = 0;
  for (const key of new Set([...left.keys(), ...right.keys()])) {
    const x = left.get(key) ?? [];
    const y = right.get(key) ?? [];
    const [first] = [...y, ...x];
    const was = versionsOf(x);
    const now = versionsOf(y);
    const gone = was.filter((v) => !now.includes(v));
    const came = now.filter((v) => !was.includes(v));
    if (!gone.length && !came.length) {
      same++;
      continue;
    }
    let status: PackageStatus = 'changed';
    if (!x.length) status = 'added';
    else if (!y.length) status = 'removed';
    else if (gone.length === 1 && came.length === 1) {
      const order = COMPARE[first.kind](gone[0], came[0]);
      status = order < 0 ? 'upgraded' : order > 0 ? 'downgraded' : 'changed';
    }
    const single = was.length === 1 && now.length === 1;
    changes.push({
      key,
      kind: first.kind,
      name: first.name,
      arch: first.arch,
      status,
      before: was,
      after: now,
      beforeSize: sizeOf(x),
      afterSize: sizeOf(y),
      license: y.find((p) => p.license)?.license ?? x.find((p) => p.license)?.license,
      inline: single ? inlineDiff(was[0], now[0]) : null,
    });
  }
  changes.sort((a, b) => a.name.localeCompare(b.name) || (a.arch ?? '').localeCompare(b.arch ?? ''));
  return { changes, same, total: [left.size, right.size], size: [total(before), total(after)] };
}

// A package in one line, as a hint's diff shows it.
export const packageLine = (c: Pick<PackageChange, 'name' | 'arch'>, version: string): string => `${c.name}${c.arch ? `:${c.arch}` : ''} ${version}`;

// How many packages a hint lists before it says there are more.
const HINT_LINES = 15;

const major = (os: OsRelease): string => os.versionId.split('.')[0];

export function packageHints(diff: PackageDiff, before: OsRelease | null, after: OsRelease | null): Hint[] {
  const hints: Hint[] = [];

  if (before?.name && after?.name && before.name !== after.name) {
    const other = before.id !== after.id || major(before) !== major(after);
    hints.push({
      severity: other ? 'warning' : 'info',
      section: 'packages',
      title: other ? 'The base distribution changed' : 'The base distribution was updated',
      detail: other ? 'Every system package comes from the new release: libraries, the shell and the package manager may not be the ones you tested with.' : undefined,
      diff: { before: before.name, after: after.name },
    });
  }

  const lines = (changes: readonly PackageChange[], side: 'before' | 'after') =>
    changes.slice(0, HINT_LINES).map((c) => packageLine(c, c[side].join(', '))).join('\n');
  const cut = (n: number) => (n > HINT_LINES ? `Showing ${HINT_LINES} of ${n.toLocaleString()}. The list of packages has them all.` : undefined);

  const down = diff.changes.filter((c) => c.status === 'downgraded');
  if (down.length) {
    hints.push({
      severity: 'warning',
      section: 'packages',
      title: down.length === 1 ? `${down[0].name} went to an older version` : `${down.length.toLocaleString()} packages went to an older version`,
      detail: ['The new image carries an older version than the old one did. Check that it is on purpose.', cut(down.length)].filter(Boolean).join(' '),
      diff: { before: lines(down, 'before'), after: lines(down, 'after') },
    });
  }

  const removed = diff.changes.filter((c) => c.status === 'removed');
  if (removed.length) {
    hints.push({
      severity: 'info',
      section: 'packages',
      title: removed.length === 1 ? `${removed[0].name} was removed` : `${removed.length.toLocaleString()} packages were removed`,
      detail: ['Whatever calls them (the entrypoint, a script, a healthcheck) will fail.', cut(removed.length)].filter(Boolean).join(' '),
      diff: { before: lines(removed, 'before'), after: '' },
    });
  }
  return hints;
}
