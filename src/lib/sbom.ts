// A software bill of materials of an image, in CycloneDX 1.5 JSON: what the package
// databases of the layers say is installed, each package with its purl, version,
// architecture and license. Framework-free, and with no clock: the caller gives the
// time, so the same image gives the same file.
//
// What it lists is what cargopeek reads (dpkg, apk, rpm, Python metadata and npm
// manifests), not every program in the image: a binary copied in by a build step
// has no package record, and the document says so with a composition of
// "incomplete".
import type { InstalledPackage } from './inventory';
import type { OsRelease, PackageKind } from './packages';
import { DOCKER_HUB } from './ref';
import type { ImageRef } from './ref';

export interface SbomInput {
  image: ImageRef;
  // The digest of the manifest that was read, when known.
  digest: string | null;
  // "linux/amd64".
  platform: string | null;
  os: OsRelease | null;
  packages: readonly InstalledPackage[];
  // The digest of each layer, by the layer index `InstalledPackage.layer` uses.
  layerDigests: readonly string[];
  // ISO 8601, from the caller.
  timestamp: string;
}

export interface CycloneDx {
  bomFormat: 'CycloneDX';
  specVersion: '1.5';
  version: 1;
  metadata: Record<string, unknown>;
  components: Record<string, unknown>[];
  compositions: Record<string, unknown>[];
}

// purl: everything but the unreserved characters is percent encoded in each part.
const enc = (part: string) => encodeURIComponent(part).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

function qualifiers(values: Record<string, string | undefined>): string {
  const pairs = Object.entries(values)
    .filter((e): e is [string, string] => Boolean(e[1]))
    .sort(([a], [b]) => a.localeCompare(b))
    // A slash is not a separator inside a qualifier, and a repository URL is easier to read with them.
    .map(([key, value]) => `${key}=${enc(value).replace(/%2F/g, '/')}`);
  return pairs.length ? `?${pairs.join('&')}` : '';
}

const PURL_TYPE: Record<PackageKind, string> = {
  deb: 'deb', apk: 'apk', rpm: 'rpm', npm: 'npm', pypi: 'pypi', maven: 'maven', go: 'golang', gem: 'gem', composer: 'composer', nuget: 'nuget',
};
// Used when the image does not say which distribution it is.
const DEFAULT_NAMESPACE: Partial<Record<PackageKind, string>> = { deb: 'debian', apk: 'alpine' };

// The Package URL of an installed package (https://github.com/package-url/purl-spec).
export function packageUrl(pkg: InstalledPackage, os: OsRelease | null): string {
  const type = PURL_TYPE[pkg.kind];
  if (pkg.kind === 'npm') {
    // "@scope/name": the scope is the namespace, and its "@" is encoded.
    const slash = pkg.name.indexOf('/');
    return pkg.name.startsWith('@') && slash > 0
      ? `pkg:npm/${enc(pkg.name.slice(0, slash))}/${enc(pkg.name.slice(slash + 1))}@${enc(pkg.version)}`
      : `pkg:npm/${enc(pkg.name)}@${enc(pkg.version)}`;
  }
  if (pkg.kind === 'pypi') return `pkg:pypi/${enc(pkg.name)}@${enc(pkg.version)}`;
  // Maven writes "group:artifact", Go a module path, Composer "vendor/name": the group,
  // the path or the vendor is the namespace, and the rest of the name is the name.
  if (pkg.kind === 'maven') return `pkg:maven/${pkg.name.split(':').map(enc).join('/')}@${enc(pkg.version)}`;
  if (pkg.kind === 'go' || pkg.kind === 'composer') return `pkg:${type}/${pkg.name.split('/').map(enc).join('/')}@${enc(pkg.version)}`;
  if (pkg.kind === 'gem' || pkg.kind === 'nuget') return `pkg:${type}/${enc(pkg.name)}@${enc(pkg.version)}`;

  const namespace = os?.id || DEFAULT_NAMESPACE[pkg.kind] || '';
  const distro = os?.id && os.versionId ? `${os.id}-${os.versionId}` : undefined;
  let version = pkg.version;
  let epoch: string | undefined;
  // For an rpm the epoch is a qualifier, not part of the version.
  if (pkg.kind === 'rpm') {
    const match = /^(\d+):(.*)$/.exec(version);
    if (match) [, epoch, version] = match;
  }
  return `pkg:${type}/${namespace ? `${enc(namespace)}/` : ''}${enc(pkg.name)}@${enc(version)}${qualifiers({ arch: pkg.arch, distro, epoch })}`;
}

// The OCI image: pkg:oci/<name>@<digest>?repository_url=<registry/repository>&tag=<tag>.
function imageUrl(image: ImageRef, digest: string): string {
  const registry = image.registry === DOCKER_HUB ? 'docker.io' : image.registry;
  const name = image.repo.slice(image.repo.lastIndexOf('/') + 1);
  return `pkg:oci/${enc(name)}@${enc(digest)}${qualifiers({ repository_url: `${registry}/${image.repo}`, tag: image.tag ?? undefined })}`;
}

export function cycloneDx(input: SbomInput): CycloneDx {
  const { image, digest, platform, os, packages, layerDigests, timestamp } = input;
  const registry = image.registry === DOCKER_HUB ? '' : `${image.registry}/`;

  const subject: Record<string, unknown> = {
    type: 'container',
    'bom-ref': 'image',
    name: `${registry}${image.repo}`,
  };
  const version = image.tag ?? digest;
  if (version) subject.version = version;
  const sha = digest && /^sha256:([0-9a-f]{64})$/.exec(digest);
  if (digest) subject.purl = imageUrl(image, digest);
  if (sha) subject.hashes = [{ alg: 'SHA-256', content: sha[1] }];
  if (platform) subject.properties = [{ name: 'cargopeek:platform', value: platform }];

  const refs = new Map<string, number>();
  const components: Record<string, unknown>[] = [];
  if (os && os.id) {
    components.push({
      type: 'operating-system',
      'bom-ref': 'os',
      name: os.id,
      ...(os.versionId ? { version: os.versionId } : {}),
      ...(os.name ? { description: os.name } : {}),
    });
  }
  for (const pkg of packages) {
    // A library only its file name identified has no Package URL: the document would
    // state a group the archive never gave. It says how it was found instead.
    const purl = pkg.inferred ? null : packageUrl(pkg, os);
    const ref = purl ?? `jar:${enc(pkg.name)}@${enc(pkg.version)}`;
    // Two packages can share a purl (the same npm package at two versions of a
    // manifest, never in our own listing); the reference must still be unique.
    const seen = refs.get(ref) ?? 0;
    refs.set(ref, seen + 1);
    const properties: { name: string; value: string }[] = [];
    if (layerDigests[pkg.layer]) properties.push({ name: 'cargopeek:layer', value: layerDigests[pkg.layer] });
    if (pkg.size !== undefined) properties.push({ name: 'cargopeek:installed-size', value: String(pkg.size) });
    if (pkg.source) properties.push({ name: 'cargopeek:source-package', value: pkg.source });
    if (pkg.sourceVersion) properties.push({ name: 'cargopeek:source-version', value: pkg.sourceVersion });
    if (pkg.inferred) properties.push({ name: 'cargopeek:identified-by', value: pkg.inferred });
    const colon = pkg.name.indexOf(':');
    if (pkg.inferred && colon > 0) properties.push({ name: 'cargopeek:maven-group-guess', value: pkg.name.slice(0, colon) });
    const component: Record<string, unknown> = {
      type: 'library',
      'bom-ref': seen ? `${ref}#${seen + 1}` : ref,
      name: pkg.inferred && colon > 0 ? pkg.name.slice(colon + 1) : pkg.name,
      version: pkg.version,
      ...(purl ? { purl } : {}),
    };
    // A license is kept as the package writes it: most are not SPDX identifiers
    // (`GPLv2+ and LGPLv3+`), and a wrong identifier makes the document invalid.
    if (pkg.license) component.licenses = [{ license: { name: pkg.license } }];
    component.evidence = { occurrences: [{ location: `/${pkg.path}` }] };
    if (properties.length) component.properties = properties;
    components.push(component);
  }

  return {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    version: 1,
    metadata: {
      timestamp,
      tools: { components: [{ type: 'application', name: 'cargopeek' }] },
      component: subject,
    },
    components,
    // Package databases are all it reads: say the list may not be everything.
    compositions: [{ aggregate: 'incomplete', assemblies: ['image'] }],
  };
}

// The file name of the download: "nginx_1.25.cdx.json".
export function sbomFileName(image: ImageRef): string {
  const name = image.repo.slice(image.repo.lastIndexOf('/') + 1);
  const label = [name, image.tag ?? image.digest?.slice(7, 19)].filter(Boolean).join('_');
  return `${label.replace(/[^A-Za-z0-9._-]+/g, '-')}.cdx.json`;
}
