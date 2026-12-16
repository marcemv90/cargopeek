// What is installed in an image, from the package lists of its layers, grouped
// the way vulnerability databases name things.
import { osEcosystem, parseOsRelease } from './packages';
import type { PackageKind, PackageSource, Pkg } from './packages';
import type { IndexResult } from './protocol';

// A thing OSV is asked about. For OS packages it is the source package, so
// libssl3 and openssl are one component.
export interface Component {
  // OSV ecosystem: "Debian:12", "Ubuntu:22.04:LTS", "Alpine:v3.19", "PyPI", "npm".
  ecosystem: string;
  kind: PackageKind;
  name: string;
  version: string;
  // Installed packages built from it, when they are named differently.
  packages: string[];
  // 0-based index of the first layer that has exactly this name and version.
  layer: number;
}

export interface Inventory {
  components: Component[];
  // PRETTY_NAME of the image's distribution, when it says, and the OSV
  // ecosystem its system packages are checked against.
  os: string | null;
  ecosystem: string | null;
  // Installed packages found, before grouping.
  total: number;
  // What could not be checked, in words for the user.
  skipped: string[];
}

// Where the rpm database lives. It is a SQLite or Berkeley DB file we do not read.
const RPM_DIRS = ['var/lib/rpm/', 'usr/lib/sysimage/rpm/'];

const basename = (path: string) => path.slice(path.lastIndexOf('/') + 1);

// Removes what a layer deletes from the files lower layers wrote. Whiteouts
// hide the named path, and an opaque marker hides everything below a folder.
function applyWhiteouts(sources: Map<string, unknown>, entries: IndexResult['entries']): void {
  if (!sources.size) return;
  const hidden = new Set<string>();
  const opaque = new Set<string>();
  for (const { path } of entries) {
    const name = basename(path);
    if (!name.startsWith('.wh.')) continue;
    const dir = path.slice(0, path.length - name.length);
    if (name === '.wh..wh..opq') opaque.add(dir.slice(0, -1));
    else hidden.add(dir + name.slice(4));
  }
  if (!hidden.size && !opaque.size) return;
  for (const path of sources.keys()) {
    const parts = path.split('/');
    let prefix = '';
    for (let i = 0; i < parts.length; i++) {
      prefix = i ? `${prefix}/${parts[i]}` : parts[i];
      if (hidden.has(prefix) || (i < parts.length - 1 && opaque.has(prefix))) {
        sources.delete(path);
        break;
      }
    }
  }
}

export function buildInventory(layers: readonly IndexResult[]): Inventory {
  // The latest content of every file that lists packages, still on disk.
  const sources = new Map<string, PackageSource>();
  const firstLayer = new Map<string, number>();
  let osRelease: string | null = null;
  let rpm = false;

  layers.forEach((layer, index) => {
    applyWhiteouts(sources, layer.entries);
    for (const source of layer.packages ?? []) {
      sources.set(source.path, source);
      for (const pkg of source.packages) {
        const key = `${pkg.kind}\0${pkg.name}\0${pkg.version}`;
        if (!firstLayer.has(key)) firstLayer.set(key, index);
      }
    }
    osRelease = layer.osRelease ?? osRelease;
    if (!rpm) rpm = layer.entries.some((e) => e.type === 'file' && RPM_DIRS.some((dir) => e.path.startsWith(dir)));
  });

  const os = osRelease === null ? null : parseOsRelease(osRelease);
  const ecosystem = os ? osEcosystem(os) : null;
  const skipped: string[] = [];
  const components = new Map<string, Component>();
  const seen = new Set<string>();
  let total = 0;
  const unchecked = new Set<PackageKind>();

  for (const { packages } of sources.values()) {
    for (const pkg of packages) {
      const identity = `${pkg.kind}\0${pkg.name}\0${pkg.version}`;
      if (seen.has(identity)) continue;
      seen.add(identity);
      total++;
      const target = ecosystemOf(pkg, ecosystem);
      if (!target) {
        unchecked.add(pkg.kind);
        continue;
      }
      const name = pkg.source ?? pkg.name;
      const version = pkg.sourceVersion ?? pkg.version;
      const key = `${target}\0${name}\0${version}`;
      const layer = firstLayer.get(identity) ?? 0;
      const known = components.get(key);
      if (known) {
        known.layer = Math.min(known.layer, layer);
        if (pkg.name !== name && !known.packages.includes(pkg.name)) known.packages.push(pkg.name);
      } else {
        components.set(key, { ecosystem: target, kind: pkg.kind, name, version, packages: pkg.name !== name ? [pkg.name] : [], layer });
      }
    }
  }

  if (unchecked.size) {
    const names = [...unchecked].map((k) => (k === 'deb' ? 'Debian' : 'Alpine')).join(' and ');
    skipped.push(os?.name
      ? `${names} packages of ${os.name} are not checked: OSV has no advisories for this release.`
      : `${names} packages are not checked: the image does not say which release it is.`);
  }
  if (rpm) skipped.push('This image has an rpm database. rpm packages are not supported yet.');

  return {
    components: [...components.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version)),
    os: os?.name || null,
    ecosystem,
    total,
    skipped,
  };
}

// Language packages are published for every system; OS packages need the
// ecosystem of the release they were built for.
function ecosystemOf(pkg: Pkg, os: string | null): string | null {
  if (pkg.kind === 'pypi') return 'PyPI';
  if (pkg.kind === 'npm') return 'npm';
  if (!os) return null;
  const family = os.split(':')[0];
  return (pkg.kind === 'deb' ? family === 'Debian' || family === 'Ubuntu' : family === 'Alpine') ? os : null;
}
