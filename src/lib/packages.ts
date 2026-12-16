// Finds the installed packages of an image from the files layers write: the
// dpkg and apk databases, Python metadata directories and npm package.json
// files. Framework-free, so the layer worker and the tests share it.

export type PackageKind = 'deb' | 'apk' | 'pypi' | 'npm';

export interface Pkg {
  kind: PackageKind;
  name: string;
  version: string;
  // Source package and its version, for the OS packages that come from a
  // bigger one (libssl3 is built from openssl). Security advisories of the
  // distributions are written against the source package.
  source?: string;
  sourceVersion?: string;
}

// One file that lists packages, with what it listed when a layer wrote it. A
// later layer that writes the same path replaces it, and a whiteout removes it.
export interface PackageSource {
  path: string;
  packages: Pkg[];
}

// Which files the worker reads for packages, and how.
export type SourceKind = 'dpkg' | 'apk' | 'npm' | 'os-release';

const DPKG_STATUS = 'var/lib/dpkg/status';
const DPKG_PARTS = 'var/lib/dpkg/status.d/';
const APK_DB = 'lib/apk/db/installed';
const PYTHON_INFO = /^(.*\/)?(?:site|dist)-packages\/[^/]+\.(?:dist|egg)-info(?=\/|$)/;
const NPM_MANIFEST = /^(?:.*\/)?node_modules\/((?:@[^/]+\/)?[^./][^/]*)\/package\.json$/;

// Files whose content is read. Python packages are named by their directory,
// so they need no reading (see pythonSource).
export function sourceKind(path: string): SourceKind | null {
  if (path === DPKG_STATUS) return 'dpkg';
  if (path.startsWith(DPKG_PARTS) && !path.slice(DPKG_PARTS.length).includes('/') && !path.endsWith('.md5sums')) return 'dpkg';
  if (path === APK_DB) return 'apk';
  if (path === 'etc/os-release' || path === 'usr/lib/os-release') return 'os-release';
  if (NPM_MANIFEST.test(path)) return 'npm';
  return null;
}

// The directory that names a Python package, e.g.
// "usr/lib/python3.12/site-packages/jinja2-3.1.2.dist-info", or null.
export const pythonSource = (path: string): string | null => PYTHON_INFO.exec(path)?.[0] ?? null;

// PEP 503: runs of "-", "_" and "." are one "-", and case does not matter.
export const normalizePythonName = (name: string): string => name.toLowerCase().replace(/[-_.]+/g, '-');

// "Jinja2-3.1.2.dist-info" and "foo-1.0-py3.9.egg-info" name the package and
// its version. The version is the part after the first "-" followed by a digit.
export function parsePythonInfo(dir: string): Pkg | null {
  const base = dir.slice(dir.lastIndexOf('/') + 1);
  const match = /^(.+?)-(\d[^-]*)(?:-py[\d.]+)?\.(?:dist|egg)-info$/.exec(base);
  if (!match) return null;
  return { kind: 'pypi', name: normalizePythonName(match[1]), version: match[2] };
}

export function parseNpmManifest(text: string): Pkg | null {
  let json: unknown;
  try { json = JSON.parse(text); } catch { return null; }
  if (typeof json !== 'object' || json === null) return null;
  const { name, version } = json as { name?: unknown; version?: unknown };
  if (typeof name !== 'string' || !name || typeof version !== 'string' || !version) return null;
  return { kind: 'npm', name, version };
}

// Debian control files: paragraphs of "Field: value" lines, separated by
// blank lines. Lines that start with a space continue the previous field.
function paragraphs(text: string): Map<string, string>[] {
  const out: Map<string, string>[] = [];
  let fields = new Map<string, string>();
  const flush = () => {
    if (fields.size) out.push(fields);
    fields = new Map();
  };
  for (const line of text.split('\n')) {
    if (!line.trim()) flush();
    else if (!/^\s/.test(line)) {
      const colon = line.indexOf(':');
      if (colon > 0) fields.set(line.slice(0, colon), line.slice(colon + 1).trim());
    }
  }
  flush();
  return out;
}

// "openssl" or "glibc (2.36-9+deb12u4)".
function parseSource(value: string | undefined): { source?: string; sourceVersion?: string } {
  const match = /^([^\s(]+)(?:\s*\(([^)\s]+)\))?/.exec(value ?? '');
  return match ? { source: match[1], sourceVersion: match[2] } : {};
}

export function parseDpkgStatus(text: string): Pkg[] {
  const out: Pkg[] = [];
  for (const fields of paragraphs(text)) {
    const name = fields.get('Package');
    const version = fields.get('Version');
    if (!name || !version) continue;
    // Removed packages keep a record ("deinstall ok config-files"). Files in
    // status.d have no Status line at all.
    const status = fields.get('Status');
    if (status !== undefined && status.split(/\s+/).at(-1) !== 'installed') continue;
    const { source, sourceVersion } = parseSource(fields.get('Source'));
    const pkg: Pkg = { kind: 'deb', name, version };
    if (source && source !== name) pkg.source = source;
    // A source without a version in brackets has the version of the package.
    if (source) pkg.sourceVersion = sourceVersion ?? version;
    out.push(pkg);
  }
  return out;
}

// Alpine's database: paragraphs of one-letter fields, P name, V version and
// o origin (the source package).
export function parseApkInstalled(text: string): Pkg[] {
  const out: Pkg[] = [];
  let name = '';
  let version = '';
  let origin = '';
  const flush = () => {
    if (name && version) {
      const pkg: Pkg = { kind: 'apk', name, version };
      if (origin && origin !== name) pkg.source = origin;
      out.push(pkg);
    }
    name = version = origin = '';
  };
  for (const line of text.split('\n')) {
    if (!line) flush();
    else if (line.startsWith('P:')) name = line.slice(2).trim();
    else if (line.startsWith('V:')) version = line.slice(2).trim();
    else if (line.startsWith('o:')) origin = line.slice(2).trim();
  }
  flush();
  return out;
}

export interface OsRelease {
  id: string;
  name: string;
  versionId: string;
  version: string;
}

// /etc/os-release: KEY=value or KEY="value" lines.
export function parseOsRelease(text: string): OsRelease {
  const fields = new Map<string, string>();
  for (const line of text.split('\n')) {
    const match = /^([A-Z_]+)=(.*)$/.exec(line.trim());
    if (!match) continue;
    const value = match[2].trim();
    fields.set(match[1], /^(["']).*\1$/.test(value) ? value.slice(1, -1) : value);
  }
  return {
    id: (fields.get('ID') ?? '').toLowerCase(),
    name: fields.get('PRETTY_NAME') ?? fields.get('NAME') ?? '',
    versionId: fields.get('VERSION_ID') ?? '',
    version: fields.get('VERSION') ?? '',
  };
}

// The OSV ecosystem that publishes advisories for this distribution release,
// or null when it is not one we know. OSV names them "Debian:12",
// "Ubuntu:22.04:LTS" and "Alpine:v3.19".
export function osEcosystem(os: OsRelease): string | null {
  const [major, minor] = os.versionId.split('.');
  switch (os.id) {
    case 'debian':
      return /^\d+$/.test(major ?? '') ? `Debian:${major}` : null;
    case 'ubuntu':
      return major && minor ? `Ubuntu:${major}.${minor}${/\bLTS\b/.test(os.version) ? ':LTS' : ''}` : null;
    case 'alpine':
      return major && minor && /^\d+$/.test(major) && /^\d+$/.test(minor) ? `Alpine:v${major}.${minor}` : null;
    default:
      return null;
  }
}
