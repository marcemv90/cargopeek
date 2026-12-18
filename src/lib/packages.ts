// Finds the installed packages of an image from the files layers write: the
// dpkg, apk and rpm databases, and what applications bring with them: Python
// metadata directories, npm package.json files, Ruby gem specifications, PHP's
// installed.json, .NET's deps.json, and (read by `java.ts` and `golang.ts`) the
// libraries inside Java archives and Go programs. Framework-free, so the layer
// worker and the tests share it.

export type PackageKind = 'deb' | 'apk' | 'rpm' | 'pypi' | 'npm' | 'maven' | 'go' | 'gem' | 'composer' | 'nuget';

// The kinds that come from the system's package manager. The rest are libraries an
// application carries, found by looking at the files.
export const SYSTEM_KINDS: readonly PackageKind[] = ['deb', 'apk', 'rpm'];

// Apache Tomcat as a whole, by the Maven coordinates of its distribution. Its jars
// (`catalina.jar`, `tomcat-coyote.jar`...) carry no Maven descriptor and no version in
// their names, so the manifest of any one of them says which release the server is, and
// the release is what is listed and checked (see `tomcatFromManifest` in `java.ts`).
export const TOMCAT_SERVER = 'org.apache.tomcat:tomcat';
export const isTomcatServer = (pkg: Pick<Pkg, 'kind' | 'name'>): boolean => pkg.kind === 'maven' && pkg.name === TOMCAT_SERVER;

export interface Pkg {
  kind: PackageKind;
  name: string;
  // For an rpm, `[epoch:]version-release`, as `rpm -q --qf %{EVR}` writes it.
  version: string;
  // Source package and its version, for the OS packages that come from a
  // bigger one (libssl3 is built from openssl). Security advisories of the
  // distributions are written against the source package.
  source?: string;
  sourceVersion?: string;
  // What the package database says, when it does: the architecture, the
  // installed size in bytes and the license as the package writes it.
  arch?: string;
  size?: number;
  license?: string;
  // Set on a Java library the archive did not name (it has no META-INF/maven
  // descriptor, as Gradle and Ant write none): the artifact and the version are the
  // ones in the file name, and the group, when `name` has one, is the usual one for
  // that artifact. A guess, which every screen says. See `jarname.ts`.
  inferred?: 'file-name';
}

// One file that lists packages, with what it listed when a layer wrote it. A
// later layer that writes the same path replaces it, and a whiteout removes it.
export interface PackageSource {
  path: string;
  packages: Pkg[];
  // Set on a database that is there and gave no packages: why, as the end of
  // "was not read: ...".
  unsupported?: string;
  // Set on a Java archive that says nothing about what it is: no Maven descriptor, and
  // a file name that gives no version. Nothing can be listed for it.
  unidentified?: true;
}

// Which files the worker reads for packages, and how.
export type SourceKind = 'dpkg' | 'apk' | 'rpm' | 'npm' | 'os-release' | 'composer' | 'dotnet';

const DPKG_STATUS = 'var/lib/dpkg/status';
const DPKG_PARTS = 'var/lib/dpkg/status.d/';
const APK_DB = 'lib/apk/db/installed';
const PYTHON_INFO = /^(.*\/)?(?:site|dist)-packages\/[^/]+\.(?:dist|egg)-info(?=\/|$)/;
// The rpm database: SQLite, Berkeley DB (`Packages`) or SUSE's NDB (`Packages.db`).
// It lives in /var/lib/rpm, or in /usr/lib/sysimage/rpm where a distribution moved it.
const RPM_DATABASE = /^(?:var\/lib\/rpm|usr\/lib\/sysimage\/rpm)\/(?:rpmdb\.sqlite|Packages(?:\.db)?)$/;
const NPM_MANIFEST = /^(?:.*\/)?node_modules\/((?:@[^/]+\/)?[^./][^/]*)\/package\.json$/;
const COMPOSER_INSTALLED = /^(?:.*\/)?vendor\/composer\/installed\.json$/;
const DOTNET_DEPS = /^(?:.*\/)?[^/]+\.deps\.json$/;
// Ruby installs one specification per gem, named after it: "rails-7.0.4.gemspec".
const GEM_SPEC = /^(?:.*\/)?specifications\/(?:default\/)?([^/]+)\.gemspec$/;

// Files whose content is read. Python packages are named by their directory,
// so they need no reading (see pythonSource).
export function sourceKind(path: string): SourceKind | null {
  if (path === DPKG_STATUS) return 'dpkg';
  if (path.startsWith(DPKG_PARTS) && !path.slice(DPKG_PARTS.length).includes('/') && !path.endsWith('.md5sums')) return 'dpkg';
  if (path === APK_DB) return 'apk';
  if (RPM_DATABASE.test(path)) return 'rpm';
  if (path === 'etc/os-release' || path === 'usr/lib/os-release') return 'os-release';
  if (NPM_MANIFEST.test(path)) return 'npm';
  if (COMPOSER_INSTALLED.test(path)) return 'composer';
  if (DOTNET_DEPS.test(path)) return 'dotnet';
  return null;
}

// "rails-7.0.4" and "nokogiri-1.16.2-x86_64-linux": the name is what comes before the
// first dash that a digit follows, the version is the dotted run after it, and what
// is left is the platform the gem was built for. Null for a name that does not fit.
export function parseGemSpec(path: string): Pkg | null {
  const base = GEM_SPEC.exec(path)?.[1];
  const match = base && /^(.+?)-(\d+(?:\.[0-9A-Za-z]+)*)(?:-[A-Za-z_][\w.-]*)?$/.exec(base);
  return match ? { kind: 'gem', name: match[1], version: match[2] } : null;
}
export const isGemSpec = (path: string): boolean => GEM_SPEC.test(path);

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

// vendor/composer/installed.json: Composer 2 writes { packages: [...] }, Composer 1 a bare
// list. Each entry has a name ("symfony/console") and a version ("v6.4.1").
export function parseComposerInstalled(text: string): Pkg[] {
  let json: unknown;
  try { json = JSON.parse(text); } catch { return []; }
  const list = Array.isArray(json) ? json : isObject(json) && Array.isArray(json.packages) ? json.packages : [];
  const out: Pkg[] = [];
  for (const entry of list) {
    if (!isObject(entry) || typeof entry.name !== 'string' || typeof entry.version !== 'string' || !entry.name || !entry.version) continue;
    // "dev-main" is a branch, not a release anyone published an advisory for.
    if (entry.version.startsWith('dev-') || entry.version.endsWith('-dev')) continue;
    const pkg: Pkg = { kind: 'composer', name: entry.name, version: entry.version };
    const license = Array.isArray(entry.license) ? entry.license.filter((l): l is string => typeof l === 'string').join(' OR ') : '';
    if (license) pkg.license = license.slice(0, 200);
    out.push(pkg);
  }
  return out;
}

// An application's <name>.deps.json: its libraries as "Name/1.2.3", each a NuGet
// package, a project of the same solution, or a reference to an assembly.
export function parseDotnetDeps(text: string): Pkg[] {
  let json: unknown;
  try { json = JSON.parse(text); } catch { return []; }
  const libraries = isObject(json) && isObject(json.libraries) ? json.libraries : {};
  const out: Pkg[] = [];
  for (const [key, value] of Object.entries(libraries)) {
    if (!isObject(value) || value.type !== 'package') continue;
    const slash = key.lastIndexOf('/');
    if (slash > 0 && slash < key.length - 1) out.push({ kind: 'nuget', name: key.slice(0, slash), version: key.slice(slash + 1) });
  }
  return out;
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
  const { name, version, license } = json as { name?: unknown; version?: unknown; license?: unknown };
  if (typeof name !== 'string' || !name || typeof version !== 'string' || !version) return null;
  const pkg: Pkg = { kind: 'npm', name, version };
  // Most write a string ("MIT"); old manifests wrote { type: "MIT" }.
  const spdx = typeof license === 'string' ? license : typeof (license as { type?: unknown } | null)?.type === 'string' ? (license as { type: string }).type : '';
  if (spdx) pkg.license = spdx.slice(0, 200);
  return pkg;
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
    const arch = fields.get('Architecture');
    if (arch) pkg.arch = arch;
    // Installed-Size is in kibibytes.
    const size = Number(fields.get('Installed-Size'));
    if (Number.isFinite(size) && size > 0) pkg.size = size * 1024;
    if (source && source !== name) pkg.source = source;
    // A source without a version in brackets has the version of the package.
    if (source) pkg.sourceVersion = sourceVersion ?? version;
    out.push(pkg);
  }
  return out;
}

// Alpine's database: paragraphs of one-letter fields, P name, V version, o origin
// (the source package), A architecture, I installed size and L license.
export function parseApkInstalled(text: string): Pkg[] {
  const out: Pkg[] = [];
  let name = '';
  let version = '';
  let origin = '';
  let arch = '';
  let size = 0;
  let license = '';
  const flush = () => {
    if (name && version) {
      const pkg: Pkg = { kind: 'apk', name, version };
      if (origin && origin !== name) pkg.source = origin;
      if (arch) pkg.arch = arch;
      if (size > 0) pkg.size = size;
      if (license) pkg.license = license;
      out.push(pkg);
    }
    name = version = origin = arch = license = '';
    size = 0;
  };
  for (const line of text.split('\n')) {
    if (!line) flush();
    else if (line.startsWith('P:')) name = line.slice(2).trim();
    else if (line.startsWith('V:')) version = line.slice(2).trim();
    else if (line.startsWith('o:')) origin = line.slice(2).trim();
    else if (line.startsWith('A:')) arch = line.slice(2).trim();
    else if (line.startsWith('I:')) size = Number(line.slice(2).trim()) || 0;
    else if (line.startsWith('L:')) license = line.slice(2).trim();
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
// "Ubuntu:22.04:LTS", "Alpine:v3.19", "AlmaLinux:9", "Rocky Linux:9" and
// "Azure Linux:3". Red Hat, SUSE and openSUSE name theirs by product, which a
// release number does not tell, and Fedora, Amazon Linux and Oracle Linux have none.
export function osEcosystem(os: OsRelease): string | null {
  const [major, minor] = os.versionId.split('.');
  switch (os.id) {
    case 'debian':
      return /^\d+$/.test(major ?? '') ? `Debian:${major}` : null;
    case 'ubuntu':
      return major && minor ? `Ubuntu:${major}.${minor}${/\bLTS\b/.test(os.version) ? ':LTS' : ''}` : null;
    case 'alpine':
      return major && minor && /^\d+$/.test(major) && /^\d+$/.test(minor) ? `Alpine:v${major}.${minor}` : null;
    case 'almalinux':
      return /^\d+$/.test(major ?? '') ? `AlmaLinux:${major}` : null;
    case 'rocky':
      return /^\d+$/.test(major ?? '') ? `Rocky Linux:${major}` : null;
    // Mariner is Azure Linux 2.
    case 'azurelinux':
    case 'mariner':
      return /^\d+$/.test(major ?? '') ? `Azure Linux:${major}` : null;
    default:
      return null;
  }
}
