import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { expect, test, vi } from 'vitest';
import { fixedVersion } from '../src/lib/findings';
import { indexLayerStream } from '../src/lib/indexer';
import { buildInventory, listPackages } from '../src/lib/inventory';
import type { InstalledPackage } from '../src/lib/inventory';
import { parseManifest, readJavaArchive, tomcatFromManifest } from '../src/lib/java';
import { createOsvClient, parseVuln } from '../src/lib/osv';
import type { IndexResult } from '../src/lib/protocol';
import { parseRef } from '../src/lib/ref';
import { cycloneDx } from '../src/lib/sbom';
import { scanComponents } from '../src/lib/scan';
import { compareVersions } from '../src/lib/versions';

// Apache Tomcat's jars are built with Ant: no META-INF/maven, no release in the file
// names. What they have is a manifest. These are the real ones of 10.1.60 (the binary
// distribution), with the long Export-Package line cut short, and with CRLF line ends
// and a folded line as the Java tools write them.
const crlf = (lines: string[]) => `${lines.join('\r\n')}\r\n\r\n`;
const MANIFESTS = {
  catalina: crlf([
    'Manifest-Version: 1.0',
    'Bundle-License: https://www.apache.org/licenses/LICENSE-2.0.txt',
    'Bundle-Name: tomcat-catalina',
    'Bundle-SymbolicName: org.apache.tomcat-catalina',
    'Bundle-Version: 10.1.60',
    'Export-Package: org.apache.catalina.authenticator;version="10.1.60";us',
    ' es:="jakarta.servlet,jakarta.servlet.http"',
    'Implementation-Title: Apache Tomcat',
    'Implementation-Vendor: Apache Software Foundation',
    'Implementation-Version: 10.1.60',
    'Specification-Title: Apache Tomcat',
    'Specification-Version: 10.1',
  ]),
  // The API jars name the Jakarta specification in their own headers, not Tomcat.
  servletApi: crlf([
    'Manifest-Version: 1.0',
    'Bundle-SymbolicName: org.apache.tomcat-servlet-api',
    'Bundle-Version: 10.1.60',
    '',
    'Name: jakarta/servlet/',
    'Implementation-Title: jakarta.servlet',
    'Implementation-Vendor: Apache Software Foundation',
    'Implementation-Version: 6.0',
  ]).replace(/\r\n\r\n\r\nName/, '\r\n\r\nName'),
  jdbcPool: crlf(['Manifest-Version: 1.0', 'Bundle-Version: 10.1.60', 'Bundle-SymbolicName: org.apache.tomcat.jdbc']),
  bootstrap: crlf([
    'Manifest-Version: 1.0',
    'Main-Class: org.apache.catalina.startup.Bootstrap',
    'Specification-Title: Apache Tomcat Bootstrap',
    'Specification-Version: 10.1',
    'Implementation-Title: Apache Tomcat Bootstrap',
    'Implementation-Version: 10.1.60',
    'Implementation-Vendor: Apache Software Foundation',
  ]),
};

test('reads the main section of a manifest: folded lines, either line end, the first value', () => {
  const main = parseManifest(MANIFESTS.catalina);
  expect(main.get('implementation-version')).toBe('10.1.60');
  // A line that starts with a space continues the one before it, minus that space.
  expect(main.get('export-package')).toBe('org.apache.catalina.authenticator;version="10.1.60";uses:="jakarta.servlet,jakarta.servlet.http"');
  // The headers of single entries come after a blank line and are not the archive's.
  expect(parseManifest(MANIFESTS.servletApi).get('implementation-version')).toBeUndefined();
  expect(parseManifest('Name: a\nName: b\nOther: c\n').get('name')).toBe('a');
  expect(parseManifest('Implementation-Version: 1\rBundle-Version: 2\r').get('bundle-version')).toBe('2');
  expect(parseManifest('IMPLEMENTATION-TITLE: x\n').get('implementation-title')).toBe('x');
  expect(parseManifest('').size).toBe(0);
  // Nothing to continue: a folded line first, or after a repeated name, is dropped.
  expect(parseManifest(' lost\nA: 1\nA: 2\n x\n').get('a')).toBe('1');
});

test('a Tomcat jar is the server at its release, whichever way its manifest says so', () => {
  const tomcat = (version: string) => ({ kind: 'maven', name: 'org.apache.tomcat:tomcat', version });
  expect(tomcatFromManifest(MANIFESTS.catalina)).toEqual(tomcat('10.1.60'));
  expect(tomcatFromManifest(MANIFESTS.bootstrap)).toEqual(tomcat('10.1.60'));
  // Jars that name the specification, and the JDBC pool, go by their OSGi name.
  expect(tomcatFromManifest(MANIFESTS.servletApi)).toEqual(tomcat('10.1.60'));
  expect(tomcatFromManifest(MANIFESTS.jdbcPool)).toEqual(tomcat('10.1.60'));
  // Tomcat 9 wrote its milestones with a dot, Tomcat 10 and 11 with a dash.
  expect(tomcatFromManifest(MANIFESTS.catalina.replace(/10\.1\.60/g, '9.0.0.M26'))).toEqual(tomcat('9.0.0.M26'));
  expect(tomcatFromManifest(MANIFESTS.catalina.replace(/10\.1\.60/g, '11.0.0-M5'))).toEqual(tomcat('11.0.0-M5'));
});

test('what is not Tomcat is not read as Tomcat', () => {
  const as = (title: string, vendor: string, version: string) =>
    crlf([`Implementation-Title: ${title}`, `Implementation-Vendor: ${vendor}`, `Implementation-Version: ${version}`]);
  const asf = 'Apache Software Foundation';
  expect(tomcatFromManifest(as('Apache Tomcat', asf, '10.1.60'))).not.toBeNull();
  // Another project with the same title, or no vendor, or a vendor's own build suffix.
  expect(tomcatFromManifest(as('Apache Tomcat', 'Somebody else', '10.1.60'))).toBeNull();
  expect(tomcatFromManifest(crlf(['Implementation-Title: Apache Tomcat', 'Implementation-Version: 10.1.60']))).toBeNull();
  expect(tomcatFromManifest(as('Apache Tomcat', asf, '10.1.60.redhat-00001'))).toBeNull();
  expect(tomcatFromManifest(as('Apache Tomcat', asf, '10.1'))).toBeNull();
  expect(tomcatFromManifest(as('Apache Tomcat', asf, '${project.version}'))).toBeNull();
  expect(tomcatFromManifest(as('Apache Tomcat JDBC Pool Extras', asf, '10.1.60'))).toBeNull();
  expect(tomcatFromManifest(as('Apache Commons Daemon', asf, '1.6.1'))).toBeNull();
  // The Tomcat Native library has an OSGi name of the same shape and a release of its own.
  expect(tomcatFromManifest(crlf(['Bundle-SymbolicName: org.apache.tomcat.native', 'Bundle-Version: 1.3.1']))).toBeNull();
  expect(tomcatFromManifest(crlf(['Bundle-SymbolicName: org.apache.tomcat-catalina', 'Bundle-Version: 10.1.60-SNAPSHOT']))).toBeNull();
  expect(tomcatFromManifest(crlf(['Bundle-SymbolicName: org.apache.tomcatx', 'Bundle-Version: 10.1.60']))).toBeNull();
  expect(tomcatFromManifest('')).toBeNull();
  expect(tomcatFromManifest('not a manifest at all')).toBeNull();
});

// ---------------------------------------------------------------------------
// Through the archive reader

// A ZIP writer for these tests only (the one of the Java tests, cut down).
function zip(members: { name: string; data: Uint8Array | string }[]): Uint8Array {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const { name, data } of members) {
    const raw = Buffer.from(data);
    const body = deflateRawSync(raw);
    const nameBytes = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    parts.push(local, nameBytes, body);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(body.length, 20);
    entry.writeUInt32LE(raw.length, 24);
    entry.writeUInt16LE(nameBytes.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, nameBytes);
    offset += local.length + nameBytes.length + body.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(members.length, 8);
  end.writeUInt16LE(members.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}
const manifestOf = (text: string) => ({ name: 'META-INF/MANIFEST.MF', data: text });
const classFile = { name: 'org/apache/Foo.class', data: 'cafebabe' };
const jar = (manifest: string, ...more: { name: string; data: string }[]) => zip([manifestOf(manifest), classFile, ...more]);
const coordinates = (found: { name: string; version: string }[] | null) => (found ?? []).map((p) => `${p.name}@${p.version}`);

test('an archive with a Tomcat manifest and no descriptor lists the server', async () => {
  expect(coordinates(await readJavaArchive(jar(MANIFESTS.catalina), 'data/tomcat/lib/catalina.jar'))).toEqual(['org.apache.tomcat:tomcat@10.1.60']);
});

test('the file a caller gave no name, the system\'s own, is not read as the server', async () => {
  // /usr/share/java belongs to the package manager, which lists it and backports fixes.
  expect(await readJavaArchive(jar(MANIFESTS.catalina), null)).toEqual([]);
});

test('a Maven descriptor says what the jar is, and the manifest adds nothing', async () => {
  const pom = { name: 'META-INF/maven/org.example/app/pom.properties', data: 'groupId=org.example\nartifactId=app\nversion=1.0\n' };
  expect(coordinates(await readJavaArchive(jar(MANIFESTS.catalina, pom), 'lib/app.jar'))).toEqual(['org.example:app@1.0']);
});

test('a Tomcat jar inside a Spring Boot style fat jar is found, and the fat jar is not the server', async () => {
  const fat = zip([
    manifestOf('Manifest-Version: 1.0\r\nMain-Class: org.springframework.boot.loader.JarLauncher\r\n\r\n'),
    { name: 'BOOT-INF/lib/tomcat-embed-core-10.1.60.jar', data: jar(MANIFESTS.catalina.replace('org.apache.tomcat-catalina', 'org.apache.tomcat-embed-core')) as unknown as string },
    { name: 'BOOT-INF/lib/other-1.0.jar', data: jar('Manifest-Version: 1.0\r\n\r\n') as unknown as string },
  ]);
  expect(coordinates(await readJavaArchive(fat, 'app/service.jar'))).toEqual(['org.apache.tomcat:tomcat@10.1.60', 'other@1.0']);
});

test('a huge or hostile manifest is not a reason to fail', async () => {
  const huge = `Manifest-Version: 1.0\r\nExport-Package: ${'a'.repeat(400_000)}\r\nImplementation-Title: Apache Tomcat\r\n\r\n`;
  expect(await readJavaArchive(jar(huge), 'lib/big.jar')).toEqual([]);
  expect(await readJavaArchive(jar('\u0000\u0001garbage'), 'lib/junk-1.0.jar')).toEqual([{ kind: 'maven', name: 'junk', version: '1.0', inferred: 'file-name' }]);
});

// ---------------------------------------------------------------------------
// Through a layer, the inventory, the lists and the SBOM

async function index(files: Record<string, string | Uint8Array>): Promise<IndexResult> {
  const root = mkdtempSync(join(tmpdir(), 'tomcat-'));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  const tar = execFileSync('tar', ['--format=posix', '-C', root, '-cf', '-', '.'], { maxBuffer: 1 << 28 });
  return indexLayerStream(new Blob([tar]).stream());
}
const ready = (layer: IndexResult) => ({ status: 'ready' as const, ...layer });

const ALMA = 'ID="almalinux"\nVERSION_ID="9.4"\nPRETTY_NAME="AlmaLinux 9.4"\n';

test('a Tomcat install is one package and one component, asked about as the Bitnami tomcat', async () => {
  const layer = await index({
    'etc/os-release': ALMA,
    'data/tomcat/lib/catalina.jar': jar(MANIFESTS.catalina),
    'data/tomcat/lib/servlet-api.jar': jar(MANIFESTS.servletApi),
    'data/tomcat/lib/tomcat-jdbc.jar': jar(MANIFESTS.jdbcPool),
    'data/tomcat/bin/bootstrap.jar': jar(MANIFESTS.bootstrap),
    // The package manager's copy, and a library with a descriptor, are not the server.
    'usr/share/java/tomcat10-catalina.jar': jar(MANIFESTS.catalina.replace(/10\.1\.60/g, '10.1.16')),
  });
  const layers = [ready(layer)];

  const listed = listPackages(layers);
  expect(listed.packages.map((p) => `${p.kind} ${p.name} ${p.version}`)).toEqual(['maven org.apache.tomcat:tomcat 10.1.60']);
  // A Tomcat that is all identified leaves no notice behind.
  expect(listed.notices).toEqual([]);

  const inventory = buildInventory(layers);
  expect(inventory.components).toEqual([
    { ecosystem: 'Bitnami', kind: 'maven', name: 'tomcat', version: '10.1.60', packages: ['org.apache.tomcat:tomcat'], layer: 0 },
  ]);
  expect(inventory.skipped).toEqual([]);
});

test('two releases in one image are two components, and one in a later layer says where it came from', async () => {
  const lower = await index({ 'opt/old/lib/catalina.jar': jar(MANIFESTS.catalina.replace(/10\.1\.60/g, '9.0.80')) });
  const upper = await index({ 'opt/new/lib/catalina.jar': jar(MANIFESTS.catalina) });
  const inventory = buildInventory([ready(lower), ready(upper)]);
  expect(inventory.components.map((c) => `${c.ecosystem} ${c.name} ${c.version} layer ${c.layer}`)).toEqual([
    'Bitnami tomcat 10.1.60 layer 1',
    'Bitnami tomcat 9.0.80 layer 0',
  ].sort((a, b) => a.localeCompare(b)));
});

test('the SBOM gives the server the coordinates of its Maven distribution, and no guess mark', () => {
  const base = { layer: 0, path: 'data/tomcat/lib/catalina.jar', kind: 'maven' as const };
  const packages: InstalledPackage[] = [{ ...base, name: 'org.apache.tomcat:tomcat', version: '10.1.60' }];
  const bom = cycloneDx({ image: parseRef('example.com/team/app:1')!, digest: null, platform: null, os: null, packages, layerDigests: [], timestamp: '2025-01-01T00:00:00Z' });
  const [component] = bom.components;
  expect(component.purl).toBe('pkg:maven/org.apache.tomcat/tomcat@10.1.60');
  expect(JSON.stringify(component.properties ?? [])).not.toContain('identified-by');
});

// ---------------------------------------------------------------------------
// What OSV says, and what the page shows

test('Bitnami versions are compared as the semver they are', () => {
  const cmp = (a: string, b: string) => compareVersions('Bitnami', a, b);
  expect(cmp('10.1.9', '10.1.10')).toBeLessThan(0);
  expect(cmp('10.1.60', '10.1.62')).toBeLessThan(0);
  expect(cmp('9.0.124', '10.1.0')).toBeLessThan(0);
  expect(cmp('11.0.0-M5', '11.0.0')).toBeLessThan(0);
  expect(cmp('10.1.60', '10.1.60')).toBe(0);
});

// The record OSV serves for CVE-2026-118028, cut to the fields the page reads.
const RECORD = {
  id: 'BIT-tomcat-2026-118028',
  modified: '2026-11-27T09:45:04Z',
  aliases: ['CVE-2026-118028'],
  summary: 'Apache Tomcat: RewriteValve [F]/[G]/[R] rule matches do not stop processing',
  details: 'Execution After Redirect (EAR) vulnerability in Apache Tomcat in RedirectValve affecting flags [F], [G] and [R].',
  references: [
    { type: 'WEB', url: 'https://nvd.nist.gov/vuln/detail/CVE-2026-118028' },
    { type: 'WEB', url: 'https://tomcat.apache.org/security-10.html#Fixed_in_Apache_Tomcat_10.1.62' },
  ],
  affected: [{
    package: { name: 'tomcat', ecosystem: 'Bitnami', purl: 'pkg:bitnami/tomcat' },
    ranges: [{ type: 'SEMVER', events: [
      { introduced: '8.5.100' }, { fixed: '9.0.0' }, { introduced: '9.0.87' }, { fixed: '9.0.124' },
      { introduced: '10.1.20' }, { fixed: '10.1.62' }, { introduced: '11.0.0' }, { fixed: '11.0.29' },
    ] }],
  }],
  database_specific: { severity: 'Critical', cpes: ['cpe:2.3:a:apache:tomcat:*:*:*:*:*:maven:*:*'] },
};

test('the fix is the one of the release line the server is on', () => {
  const record = parseVuln(RECORD)!;
  const at = (version: string) => fixedVersion(record, { ecosystem: 'Bitnami', kind: 'maven', name: 'tomcat', version, packages: [], layer: 0 });
  expect(at('10.1.60')).toBe('10.1.62');
  expect(at('10.1.20')).toBe('10.1.62');
  expect(at('9.0.100')).toBe('9.0.124');
  expect(at('11.0.27')).toBe('11.0.29');
});

test('a Tomcat image is checked against OSV as Bitnami tomcat, and the CVE comes back critical with its fix', async () => {
  const layer = await index({ 'data/tomcat/lib/catalina.jar': jar(MANIFESTS.catalina) });
  const { components } = buildInventory([ready(layer)]);
  const asked: unknown[] = [];
  const fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const address = String(url);
    if (address.endsWith('/v1/querybatch')) {
      const body = JSON.parse(String(init?.body)) as { queries: unknown[] };
      asked.push(...body.queries);
      return new Response(JSON.stringify({ results: body.queries.map(() => ({ vulns: [{ id: RECORD.id, modified: RECORD.modified }] })) }));
    }
    return new Response(JSON.stringify(RECORD));
  });
  const client = createOsvClient({ fetch: fetchFn as unknown as typeof fetch, sleep: async () => {} });
  const result = await scanComponents(components, client, null, () => {});

  expect(asked).toEqual([{ package: { name: 'tomcat', ecosystem: 'Bitnami' }, version: '10.1.60' }]);
  expect(result.affected).toBe(1);
  expect(result.findings).toHaveLength(1);
  expect(result.findings[0]).toMatchObject({
    id: 'CVE-2026-118028', cve: 'CVE-2026-118028', fixedIn: '10.1.62',
    rating: { level: 'critical' },
    title: 'Apache Tomcat: RewriteValve [F]/[G]/[R] rule matches do not stop processing',
  });
  expect(result.findings[0].component).toMatchObject({ ecosystem: 'Bitnami', name: 'tomcat', version: '10.1.60' });
});
