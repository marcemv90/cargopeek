import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { expect, test } from 'vitest';
import { indexLayerStream } from '../src/lib/indexer';
import { buildInventory, listPackages } from '../src/lib/inventory';
import type { InstalledPackage } from '../src/lib/inventory';
import { guessFromName, hasNoGroup, knownArtifacts, knownGroup, knownTable, parseJarName, resolveGuess } from '../src/lib/jarname';
import { readJavaArchive } from '../src/lib/java';
import type { Pkg } from '../src/lib/packages';
import type { IndexResult } from '../src/lib/protocol';
import { parseRef } from '../src/lib/ref';
import { cycloneDx } from '../src/lib/sbom';

// A ZIP writer for these tests only (the same one the application tests use, cut down).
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
const pomMember = (group: string, artifact: string, version: string) => ({
  name: `META-INF/maven/${group}/${artifact}/pom.properties`,
  data: `version=${version}\ngroupId=${group}\nartifactId=${artifact}\n`,
});
const classFile = { name: 'a/B.class', data: 'cafebabe' };

test('reads the artifact and the version out of a jar name', () => {
  const parse = (name: string) => parseJarName(name);
  expect(parse('guava-31.1-jre.jar')).toEqual({ artifact: 'guava', version: '31.1-jre' });
  expect(parse('/opt/app/lib/commons-lang3-3.12.0.jar')).toEqual({ artifact: 'commons-lang3', version: '3.12.0' });
  expect(parse('netty-handler-4.1.94.Final.jar')).toEqual({ artifact: 'netty-handler', version: '4.1.94.Final' });
  expect(parse('jakarta.servlet-api-5.0.0.jar')).toEqual({ artifact: 'jakarta.servlet-api', version: '5.0.0' });
  expect(parse('slf4j-api-2.0.9.JAR')).toEqual({ artifact: 'slf4j-api', version: '2.0.9' });
  expect(parse('h2-2.1.214.jar')).toEqual({ artifact: 'h2', version: '2.1.214' });
  expect(parse('log4j-1.2.17.jar')).toEqual({ artifact: 'log4j', version: '1.2.17' });
  expect(parse('jetty-server-9.4.51.v20230217.jar')).toEqual({ artifact: 'jetty-server', version: '9.4.51.v20230217' });
  expect(parse('mylib-1.0-SNAPSHOT.jar')).toEqual({ artifact: 'mylib', version: '1.0-SNAPSHOT' });
  expect(parse('scala-xml_2.13-2.1.0.jar')).toEqual({ artifact: 'scala-xml_2.13', version: '2.1.0' });
  // The platform a native library was built for and a bundle's classifier are not the version.
  expect(parse('netty-transport-native-epoll-4.1.94.Final-linux-x86_64.jar')).toEqual({ artifact: 'netty-transport-native-epoll', version: '4.1.94.Final' });
  expect(parse('tool-2.0-all.jar')).toEqual({ artifact: 'tool', version: '2.0' });
  // Gradle's own distribution splits some libraries into pieces named by a suffix.
  expect(parse('guice-5.1.0-classes.jar')).toEqual({ artifact: 'guice', version: '5.1.0' });
  expect(parse('org.eclipse.sisu.plexus-0.9.0.M4.jar')).toEqual({ artifact: 'org.eclipse.sisu.plexus', version: '0.9.0.M4' });
  // Sources, documentation and tests are not the library that runs.
  expect(parse('guava-31.1-jre-sources.jar')).toBeNull();
  expect(parse('guava-31.1-javadoc.jar')).toBeNull();
  expect(parse('mylib-1.0-tests.jar')).toBeNull();
  // No version, no dash, or not a jar.
  expect(parse('app.jar')).toBeNull();
  expect(parse('rt.jar')).toBeNull();
  expect(parse('no-maven.jar')).toBeNull();
  expect(parse('-1.0.jar')).toBeNull();
  expect(parse('2.jar')).toBeNull();
  expect(parse('guava-31.1-jre.war')).toBeNull();
  expect(parse('guava-${version}.jar')).toBeNull();
});

test('the group of a library comes from the table, never from a prefix too wide', () => {
  expect(knownGroup('guava', '31.1-jre')).toBe('com.google.guava');
  expect(knownGroup('log4j-core', '2.14.1')).toBe('org.apache.logging.log4j');
  expect(knownGroup('log4j', '1.2.17')).toBe('log4j');
  expect(knownGroup('commons-io', '2.11.0')).toBe('commons-io');
  expect(knownGroup('commons-lang3', '3.12.0')).toBe('org.apache.commons');
  expect(knownGroup('spring-core', '6.0.9')).toBe('org.springframework');
  expect(knownGroup('spring-boot-starter-web', '3.1.0')).toBe('org.springframework.boot');
  expect(knownGroup('jackson-databind', '2.15.2')).toBe('com.fasterxml.jackson.core');
  expect(knownGroup('jackson-datatype-jsr310', '2.15.2')).toBe('com.fasterxml.jackson.datatype');
  expect(knownGroup('netty-transport-native-epoll', '4.1.94.Final')).toBe('io.netty');
  expect(knownGroup('tomcat-embed-core', '9.0.75')).toBe('org.apache.tomcat.embed');
  expect(knownGroup('bcprov-jdk18on', '1.76')).toBe('org.bouncycastle');
  // An exact name wins over the family it belongs to.
  expect(knownGroup('maven-resolver-provider', '3.9.4')).toBe('org.apache.maven');
  expect(knownGroup('maven-resolver-api', '1.9.14')).toBe('org.apache.maven.resolver');
  // A project that only starts with the same words is not the library.
  expect(knownGroup('spring-petclinic', '3.1.0')).toBeNull();
  expect(knownGroup('spring', '2.5.6')).toBeNull();
  expect(knownGroup('jackson-coreutils', '1.8')).toBeNull();
  expect(knownGroup('netty-socketio', '1.7.19')).toBeNull();
  expect(knownGroup('myapp', '1.0')).toBeNull();
});

test('where the group moved between versions, the version says which', () => {
  expect(knownGroup('hibernate-core', '5.6.15.Final')).toBe('org.hibernate');
  expect(knownGroup('hibernate-core', '6.2.5.Final')).toBe('org.hibernate.orm');
  expect(knownGroup('okhttp', '4.11.0')).toBe('com.squareup.okhttp3');
  expect(knownGroup('okhttp', '2.7.5')).toBe('com.squareup.okhttp');
  expect(knownGroup('rxjava', '1.3.8')).toBe('io.reactivex');
  expect(knownGroup('rxjava', '2.2.21')).toBe('io.reactivex.rxjava2');
  expect(knownGroup('rxjava', '3.1.8')).toBe('io.reactivex.rxjava3');
  expect(knownGroup('asm', '9.5')).toBe('org.ow2.asm');
  expect(knownGroup('asm', '3.3.1')).toBe('asm');
  expect(knownGroup('groovy', '4.0.13')).toBe('org.apache.groovy');
  expect(knownGroup('groovy', '2.4.21')).toBe('org.codehaus.groovy');
  expect(knownGroup('dom4j', '2.1.4')).toBe('org.dom4j');
  expect(knownGroup('dom4j', '1.6.1')).toBe('dom4j');
  expect(knownGroup('jsch', '0.1.55')).toBe('com.jcraft');
  expect(knownGroup('jsch', '0.2.16')).toBe('com.github.mwiede');
  expect(knownGroup('plexus-cipher', '2.0')).toBe('org.codehaus.plexus');
  expect(knownGroup('plexus-cipher', '1.4')).toBe('org.sonatype.plexus');
});

test('the table has no artifact twice, no stray spaces and only plain names', () => {
  const seen = new Map<string, string>();
  for (const [group, list] of Object.entries(knownTable())) {
    expect(group, group).toMatch(/^[a-z0-9][\w.-]*$/);
    expect(list, group).not.toMatch(/^\s|\s$|\s\s/);
    for (const artifact of list.split(' ')) {
      expect(artifact, `${group}:${artifact}`).toMatch(/^[\w.-]+$/);
      expect(seen.get(artifact), `${artifact} is in ${seen.get(artifact)} and in ${group}`).toBeUndefined();
      seen.set(artifact, group);
    }
  }
  // An artifact the version rules decide is not also in a group.
  const versioned = knownArtifacts().filter((a) => !seen.has(a));
  expect(knownArtifacts().length).toBe(seen.size + versioned.length);
  // Everything the table knows answers with a group.
  for (const artifact of knownArtifacts()) expect(knownGroup(artifact, '1.0.0'), artifact).toMatch(/^[a-z0-9][\w.-]*$/);
});

test('a guess becomes group:artifact when the group is known, and stays bare when not', () => {
  const known = resolveGuess(guessFromName('guava-31.1-jre.jar')!);
  expect(known).toEqual({ kind: 'maven', name: 'com.google.guava:guava', version: '31.1-jre', inferred: 'file-name' });
  expect(hasNoGroup(known)).toBe(false);
  const unknown = resolveGuess(guessFromName('mystery-lib-2.0.jar')!);
  expect(unknown).toEqual({ kind: 'maven', name: 'mystery-lib', version: '2.0', inferred: 'file-name' });
  expect(hasNoGroup(unknown)).toBe(true);
  // What an archive said for itself is not touched, and neither is what is already resolved.
  const exact: Pkg = { kind: 'maven', name: 'com.google.guava:guava', version: '31.1-jre' };
  expect(resolveGuess(exact)).toBe(exact);
  expect(resolveGuess(known)).toBe(known);
  expect(hasNoGroup(exact)).toBe(false);
});

test('a jar with no descriptor is named by its file; one that has a descriptor is not', async () => {
  const plain = zip([classFile]);
  expect(await readJavaArchive(plain)).toEqual([]);
  expect(await readJavaArchive(plain, 'opt/lib/guava-31.1-jre.jar')).toEqual([
    { kind: 'maven', name: 'guava', version: '31.1-jre', inferred: 'file-name' },
  ]);
  // What the archive says about itself wins over the name.
  const described = zip([classFile, pomMember('com.google.guava', 'guava', '31.1-jre')]);
  expect(await readJavaArchive(described, 'guava-99.jar')).toEqual([{ kind: 'maven', name: 'com.google.guava:guava', version: '31.1-jre' }]);
  // A name that gives no version, or a WAR, names nothing.
  expect(await readJavaArchive(plain, 'opt/app.jar')).toEqual([]);
  expect(await readJavaArchive(plain, 'opt/app-1.0.war')).toEqual([]);
});

test('an application is not named by its file: the libraries inside are', async () => {
  const spring = zip([classFile]);
  const log4j = zip([classFile, pomMember('org.apache.logging.log4j', 'log4j-core', '2.14.1')]);
  const boot = zip([
    classFile,
    { name: 'BOOT-INF/lib/spring-core-6.0.9.jar', data: spring },
    { name: 'BOOT-INF/lib/log4j-core-2.14.1.jar', data: log4j },
    { name: 'BOOT-INF/lib/mystery-lib-2.0.jar', data: zip([classFile]) },
    { name: 'BOOT-INF/lib/guava-31.1-jre-sources.jar', data: zip([classFile]) },
  ]);
  const found = await readJavaArchive(boot, 'app/myapp-1.0.jar');
  expect(found!.map((p) => `${p.name}@${p.version}${p.inferred ? ' (name)' : ''}`).sort()).toEqual([
    'mystery-lib@2.0 (name)',
    'org.apache.logging.log4j:log4j-core@2.14.1',
    'spring-core@6.0.9 (name)',
  ]);
  // A shaded jar that kept the descriptors of what it absorbed is not named either.
  const shaded = zip([classFile, pomMember('com.google.guava', 'guava', '31.1-jre')]);
  expect(coordinates(await readJavaArchive(shaded, 'tool-shaded-2.0.jar'))).toEqual(['com.google.guava:guava@31.1-jre']);
});

const coordinates = (packages: { name: string; version: string }[] | null) => (packages ?? []).map((p) => `${p.name}@${p.version}`).sort();

// ---------------------------------------------------------------------------
// Through a layer, the inventory, the lists and the SBOM

async function index(files: Record<string, string | Uint8Array>): Promise<IndexResult> {
  const root = mkdtempSync(join(tmpdir(), 'jarname-'));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  const tar = execFileSync('tar', ['--format=posix', '-C', root, '-cf', '-', '.'], { maxBuffer: 1 << 28 });
  return indexLayerStream(new Blob([tar]).stream());
}

const ready = (layer: IndexResult) => ({ status: 'ready' as const, ...layer });

test('a layer with Gradle-built jars gives libraries by file name, marked, and checks the known ones', async () => {
  const layer = await index({
    'opt/app/lib/guava-31.1-jre.jar': zip([classFile]),
    'opt/app/lib/mystery-lib-2.0.jar': zip([classFile]),
    'opt/app/lib/no-maven.jar': zip([classFile]),
    'opt/app/lib/log4j-core-2.14.1.jar': zip([classFile, pomMember('org.apache.logging.log4j', 'log4j-core', '2.14.1')]),
    // The system's package manager owns these, and lists them already.
    'usr/share/java/commons-lang3-3.12.0.jar': zip([classFile]),
    'usr/share/java/rt.jar': zip([classFile]),
  });
  const bySource = Object.fromEntries(layer.packages.map((s) => [s.path, s]));
  // The index keeps what the name says and nothing more: the group is not decided here.
  expect(bySource['opt/app/lib/guava-31.1-jre.jar'].packages).toEqual([{ kind: 'maven', name: 'guava', version: '31.1-jre', inferred: 'file-name' }]);
  expect(bySource['opt/app/lib/no-maven.jar']).toMatchObject({ packages: [], unidentified: true });
  expect(bySource['usr/share/java/commons-lang3-3.12.0.jar']).toBeUndefined();
  expect(bySource['usr/share/java/rt.jar']).toBeUndefined();

  const layers = [ready(layer)];
  const listed = listPackages(layers);
  const byName = Object.fromEntries(listed.packages.map((p) => [p.name, p]));
  expect(Object.keys(byName).sort()).toEqual(['com.google.guava:guava', 'mystery-lib', 'org.apache.logging.log4j:log4j-core']);
  expect(byName['com.google.guava:guava'].inferred).toBe('file-name');
  expect(byName['mystery-lib'].inferred).toBe('file-name');
  expect(byName['org.apache.logging.log4j:log4j-core'].inferred).toBeUndefined();
  expect(listed.notices.join('\n')).toContain('"mystery-lib 2.0" is known only by its file name');
  expect(listed.notices.join('\n')).toContain('/opt/app/lib/no-maven.jar does not say which Maven library');

  const inventory = buildInventory(layers);
  const components = Object.fromEntries(inventory.components.map((c) => [c.name, c]));
  // The one with a known group is asked for, and says it is a guess; the one with a
  // descriptor does not; the unknown one is not asked for at all.
  expect(components['com.google.guava:guava']).toMatchObject({ ecosystem: 'Maven', version: '31.1-jre', approximate: true });
  expect(components['org.apache.logging.log4j:log4j-core'].approximate).toBeUndefined();
  expect(Object.keys(components)).toHaveLength(2);
  expect(inventory.skipped.join('\n')).toContain('"mystery-lib 2.0" is known only by its file name');
});

test('the same library in two places counts as the one a descriptor named', async () => {
  const described = await index({ 'srv/a/lib.jar': zip([classFile, pomMember('com.google.guava', 'guava', '31.1-jre')]) });
  const named = await index({ 'srv/b/guava-31.1-jre.jar': zip([classFile]) });
  // Whichever layer comes first, the exact one stands and the component is not a guess.
  for (const layers of [[ready(described), ready(named)], [ready(named), ready(described)]]) {
    const inventory = buildInventory(layers);
    expect(inventory.components).toHaveLength(1);
    expect(inventory.components[0]).toMatchObject({ name: 'com.google.guava:guava', version: '31.1-jre' });
    expect(inventory.components[0].approximate).toBeUndefined();
    expect(listPackages(layers).packages).toHaveLength(1);
  }
});

test('the SBOM does not state a group the archive never gave', () => {
  const base = { layer: 0, path: 'opt/app/lib/x.jar', kind: 'maven' as const, inferred: 'file-name' as const };
  const packages: InstalledPackage[] = [
    { ...base, name: 'com.google.guava:guava', version: '31.1-jre' },
    { ...base, name: 'mystery-lib', version: '2.0' },
    { ...base, inferred: undefined, name: 'org.apache.logging.log4j:log4j-core', version: '2.14.1' },
  ];
  const bom = cycloneDx({ image: parseRef('example.com/team/app:1')!, digest: null, platform: null, os: null, packages, layerDigests: [], timestamp: '2025-01-01T00:00:00Z' });
  const byName = Object.fromEntries(bom.components.map((c) => [String(c.name), c]));
  expect(byName.guava.purl).toBeUndefined();
  expect(byName.guava.properties).toEqual(expect.arrayContaining([
    { name: 'cargopeek:identified-by', value: 'file-name' },
    { name: 'cargopeek:maven-group-guess', value: 'com.google.guava' },
  ]));
  expect(byName['mystery-lib'].purl).toBeUndefined();
  expect(JSON.stringify(byName['mystery-lib'].properties)).not.toContain('group-guess');
  expect(byName['org.apache.logging.log4j:log4j-core'].purl).toBe('pkg:maven/org.apache.logging.log4j/log4j-core@2.14.1');
  const refs = bom.components.map((c) => c['bom-ref']);
  expect(new Set(refs).size).toBe(refs.length);
});
