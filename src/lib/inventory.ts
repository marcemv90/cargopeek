// What is installed in an image, from the package lists of its layers, grouped
// the way vulnerability databases name things.
import { hasNoGroup, resolveGuess } from './jarname';
import { SYSTEM_KINDS, isTomcatServer, osEcosystem, parseOsRelease } from './packages';
import type { OsRelease, PackageKind, PackageSource, Pkg } from './packages';
import type { IndexResult } from './protocol';

// A thing OSV is asked about. For OS packages it is the source package, so
// libssl3 and openssl are one component.
export interface Component {
  // OSV ecosystem: "Debian:12", "Ubuntu:22.04:LTS", "Alpine:v3.19", "PyPI", "npm",
  // "Maven", "Go", "RubyGems", "Packagist", "NuGet", and "Bitnami" for Apache Tomcat.
  ecosystem: string;
  kind: PackageKind;
  name: string;
  version: string;
  // Installed packages built from it, when they are named differently.
  packages: string[];
  // 0-based index of the first layer that has exactly this name and version.
  layer: number;
  // True when the name is a guess from a file name (a Java archive with no Maven
  // descriptor): the library may be another one with the same artifact id and version
  // in another group.
  approximate?: true;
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

// What the layers leave behind once replayed in order: the package lists still on
// disk, the first layer that had each package, and the release file.
interface Replay {
  sources: PackageSource[];
  firstLayer: Map<string, number>;
  osRelease: string | null;
}

const identityOf = (pkg: Pkg) => `${pkg.kind}\0${pkg.name}\0${pkg.version}`;

// Every package of the sources, those a file says for itself before those a file name
// guessed, so a library that is both (a descriptor in one place, a bare jar in another)
// counts as the one the file said.
function* packagesOf(sources: readonly PackageSource[]): Generator<{ source: PackageSource; pkg: Pkg }> {
  for (const guessed of [false, true]) {
    for (const source of sources) {
      for (const pkg of source.packages) if (Boolean(pkg.inferred) === guessed) yield { source, pkg };
    }
  }
}

function replay(layers: readonly IndexResult[]): Replay {
  // The latest content of every file that lists packages, still on disk.
  const sources = new Map<string, PackageSource>();
  const firstLayer = new Map<string, number>();
  let osRelease: string | null = null;

  layers.forEach((layer, index) => {
    applyWhiteouts(sources, layer.entries);
    for (const raw of layer.packages ?? []) {
      // A library known by its file name gets the group the table has for it. That is
      // done here and not when the layer is read, so a better table needs no new index.
      const source = raw.packages.some((p) => p.inferred) ? { ...raw, packages: raw.packages.map(resolveGuess) } : raw;
      sources.set(source.path, source);
      for (const pkg of source.packages) {
        const key = identityOf(pkg);
        if (!firstLayer.has(key)) firstLayer.set(key, index);
      }
    }
    osRelease = layer.osRelease ?? osRelease;
  });
  return { sources: [...sources.values()], firstLayer, osRelease };
}

// What is in the image but gave no packages, in words: package databases that could not
// be read, Java archives that say nothing about what they are, and Java libraries that
// only the file name identified and whose group nobody knows.
function unreadNotices(sources: readonly PackageSource[]): string[] {
  const notices = sources.filter((s) => s.unsupported).map((s) => `The rpm database /${s.path} was not read: ${s.unsupported}.`);
  const unnamed = sources.filter((s) => s.unidentified);
  if (unnamed.length) {
    const example = `/${unnamed[0].path}`;
    notices.push(
      unnamed.length === 1
        ? `The Java archive ${example} does not say which Maven library it is (no META-INF/maven descriptor, and its file name gives no version), so it is not listed or checked.`
        : `${unnamed.length.toLocaleString()} Java archives do not say which Maven library they are (no META-INF/maven descriptor, and their file names give no version), so they are not listed or checked. One is ${example}.`,
    );
  }
  const ungrouped = new Set<string>();
  for (const { pkg } of packagesOf(sources)) if (hasNoGroup(pkg)) ungrouped.add(`${pkg.name} ${pkg.version}`);
  if (ungrouped.size) {
    const [example] = ungrouped;
    notices.push(
      ungrouped.size === 1
        ? `The Java library "${example}" is known only by its file name, and the group it belongs to is not known, so it is listed and not checked for vulnerabilities.`
        : `${ungrouped.size.toLocaleString()} Java libraries are known only by their file names, and the group each belongs to is not known, so they are listed and not checked for vulnerabilities. One is "${example}".`,
    );
  }
  return notices;
}

// An installed package with where the image gets it from.
export interface InstalledPackage extends Pkg {
  // 0-based index of the first layer that has this name and version.
  layer: number;
  // The file that lists it: the package database, a Python metadata directory or an
  // npm package.json. The first one when the same package is listed in several.
  path: string;
}

export interface PackageList {
  packages: InstalledPackage[];
  os: OsRelease | null;
  // Package databases that are there and could not be read.
  notices: string[];
}

// Everything installed in the final filesystem, each package once.
export function listPackages(layers: readonly IndexResult[]): PackageList {
  const { sources, firstLayer, osRelease } = replay(layers);
  const seen = new Set<string>();
  const packages: InstalledPackage[] = [];
  for (const { source, pkg } of packagesOf(sources)) {
    const key = `${identityOf(pkg)}\0${pkg.arch ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    packages.push({ ...pkg, layer: firstLayer.get(identityOf(pkg)) ?? 0, path: source.path });
  }
  packages.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version) || (a.arch ?? '').localeCompare(b.arch ?? ''));
  return { packages, os: osRelease === null ? null : parseOsRelease(osRelease), notices: unreadNotices(sources) };
}

const KIND_NAME: Record<PackageKind, string> = { deb: 'Debian', apk: 'Alpine', rpm: 'rpm', pypi: 'Python', npm: 'npm', maven: 'Java', go: 'Go', gem: 'Ruby', composer: 'PHP', nuget: '.NET' };

export function buildInventory(layers: readonly IndexResult[]): Inventory {
  const { sources, firstLayer, osRelease } = replay(layers);
  const os = osRelease === null ? null : parseOsRelease(osRelease);
  const ecosystem = os ? osEcosystem(os) : null;
  const skipped: string[] = unreadNotices(sources);
  const components = new Map<string, Component>();
  const seen = new Set<string>();
  let total = 0;
  const unchecked = new Set<PackageKind>();

  for (const { pkg } of packagesOf(sources)) {
    const identity = identityOf(pkg);
    if (seen.has(identity)) continue;
    seen.add(identity);
    total++;
    // Known by file name with no group: listed, and nothing to ask OSV (the notice says so).
    if (hasNoGroup(pkg)) continue;
    const target = ecosystemOf(pkg, ecosystem);
    if (!target) {
      unchecked.add(pkg.kind);
      continue;
    }
    const { name, version } = osvPackage(pkg, target);
    const key = `${target}\0${name}\0${version}`;
    const layer = firstLayer.get(identity) ?? 0;
    const known = components.get(key);
    if (known) {
      known.layer = Math.min(known.layer, layer);
      if (pkg.name !== name && !known.packages.includes(pkg.name)) known.packages.push(pkg.name);
    } else {
      components.set(key, {
        ecosystem: target, kind: pkg.kind, name, version, packages: pkg.name !== name ? [pkg.name] : [], layer,
        ...(pkg.inferred ? { approximate: true as const } : {}),
      });
    }
  }

  if (unchecked.size) {
    const names = [...unchecked].map((k) => KIND_NAME[k]).join(' and ');
    skipped.unshift(os?.name
      ? `${names} packages of ${os.name} are not checked: OSV has no advisories cargopeek can match for this release.`
      : `${names} packages are not checked: the image does not say which release it is.`);
  }

  return {
    components: [...components.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version)),
    os: os?.name || null,
    ecosystem,
    total,
    skipped,
  };
}

// The OSV ecosystem of each kind of library an application carries. They are published
// for every system, unlike the packages of a distribution.
const LIBRARY_ECOSYSTEM: Partial<Record<PackageKind, string>> = {
  pypi: 'PyPI', npm: 'npm', maven: 'Maven', go: 'Go', gem: 'RubyGems', composer: 'Packagist', nuget: 'NuGet',
};

// Language packages are published for every system; OS packages need the
// ecosystem of the release they were built for.
function ecosystemOf(pkg: Pkg, os: string | null): string | null {
  // Apache Tomcat is asked about as Bitnami's `tomcat`. The Tomcat advisories of the last
  // months are in OSV only there (for 10.1.60, 16 records of Bitnami and none under any
  // Maven name), and they are written against the upstream release numbers, which the
  // server of the binary distribution shares. Over the older releases Bitnami lists
  // every CVE that the GitHub advisories under the Maven names do, and more.
  if (isTomcatServer(pkg)) return 'Bitnami';
  const library = LIBRARY_ECOSYSTEM[pkg.kind];
  if (library) return library;
  if (!os) return null;
  const family = os.split(':')[0];
  switch (pkg.kind) {
    case 'deb':
      return family === 'Debian' || family === 'Ubuntu' ? os : null;
    case 'apk':
      return family === 'Alpine' ? os : null;
    case 'rpm':
      return family === 'AlmaLinux' || family === 'Rocky Linux' || family === 'Azure Linux' ? os : null;
    default:
      return null;
  }
}

// The name and version an advisory of this ecosystem is written against. Debian and
// Alpine name the source package. AlmaLinux and Rocky Linux name the rpm that is
// installed, with its epoch. Azure Linux names the source package and writes the
// version without epoch and without the release tag (`.azl3`, `.cm2`).
function osvPackage(pkg: Pkg, ecosystem: string): { name: string; version: string } {
  if (ecosystem === 'Bitnami') return { name: 'tomcat', version: pkg.version };
  // Go and Composer write "v1.2.3", and the advisories of both write "1.2.3".
  if (pkg.kind === 'go' || pkg.kind === 'composer') return { name: pkg.name, version: pkg.version.replace(/^v(?=\d)/, '') };
  if (!SYSTEM_KINDS.includes(pkg.kind)) return { name: pkg.name, version: pkg.version };
  if (pkg.kind === 'rpm') {
    if (!ecosystem.startsWith('Azure Linux')) return { name: pkg.name, version: pkg.version };
    const version = (pkg.sourceVersion ?? pkg.version).replace(/^\d+:/, '').replace(/\.(?:azl|cm)\d+$/, '');
    return { name: pkg.source ?? pkg.name, version };
  }
  return { name: pkg.source ?? pkg.name, version: pkg.sourceVersion ?? pkg.version };
}
