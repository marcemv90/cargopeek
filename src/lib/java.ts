// The Maven artifacts inside a Java archive. Maven writes
// META-INF/maven/<groupId>/<artifactId>/pom.properties into every JAR it builds,
// and a fat JAR, a WAR or an EAR carries the JARs of its dependencies, so one file
// can list hundreds of libraries. A shaded JAR keeps the properties of what it
// absorbed, which is how a vulnerable copy inside another library shows up. Gradle
// and Ant write no descriptor, so a library built by them is named by its file name
// instead, and marked as a guess (see `jarname.ts`). Apache Tomcat is built with Ant and
// names no release in its file names, so its manifest says which one it is.
import { guessFromName } from './jarname';
import { TOMCAT_SERVER } from './packages';
import type { Pkg } from './packages';
import { readZipDirectory, readZipEntry } from './zip';

// What counts as an archive worth opening: the extensions Java tools write.
export const JAVA_ARCHIVE = /\.(?:jar|war|ear|hpi|jpi|kar|nar|sar|par)$/i;
const POM_PROPERTIES = /^(?:.*\/)?META-INF\/maven\/([^/]+)\/([^/]+)\/pom\.properties$/;
const MANIFEST = /^META-INF\/MANIFEST\.MF$/;
// The manifest of a Tomcat jar is mostly one long Export-Package line, a few tens of kB.
const MAX_MANIFEST = 256 << 10;
// A coordinate is words, dots, dashes and, in a version, a plus. A value that holds
// anything else is an unresolved ${placeholder} or not a coordinate at all.
const COORDINATE = /^[\w.+-]{1,200}$/;

const MAX_PROPERTIES = 16 << 10;
// An archive inside an archive (a JAR in a WAR in an EAR) and how much of them, all
// together, is opened for one file: what keeps a hostile archive from filling memory.
const MAX_DEPTH = 3;
const MAX_NESTED = 128 << 20;
const MAX_TOTAL = 512 << 20;

const decoder = new TextDecoder();

// The three lines that matter: groupId, artifactId and version. The coordinates of
// the path stand in for a file that leaves one out.
export function parsePomProperties(text: string, path: string): Pkg | null {
  const props = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith('#') || line.startsWith('!')) continue;
    const match = /^\s*([^=:\s]+)\s*[=:]\s*(.*?)\s*$/.exec(line);
    if (match && !props.has(match[1])) props.set(match[1], match[2]);
  }
  const fromPath = POM_PROPERTIES.exec(path);
  const group = props.get('groupId') ?? fromPath?.[1];
  const artifact = props.get('artifactId') ?? fromPath?.[2];
  const version = props.get('version');
  if (!group || !artifact || !version) return null;
  if (![group, artifact, version].every((part) => COORDINATE.test(part))) return null;
  return { kind: 'maven', name: `${group}:${artifact}`, version };
}

// The main section of a manifest, header names in lower case: "Name: value" lines, a
// line that starts with a space continues the one before it, and a blank line ends the
// section (what follows describes single entries). The first value of a name wins.
export function parseManifest(text: string): Map<string, string> {
  const main = new Map<string, string>();
  let last: string | null = null;
  for (const line of text.split(/\r\n|\n|\r/)) {
    if (line === '') {
      if (main.size) break;
      continue;
    }
    if (line.startsWith(' ')) {
      if (last) main.set(last, main.get(last) + line.slice(1));
      continue;
    }
    const colon = line.indexOf(': ');
    const key = colon > 0 ? line.slice(0, colon).toLowerCase() : null;
    last = key !== null && !main.has(key) ? key : null;
    if (last !== null) main.set(last, line.slice(colon + 2));
  }
  return main;
}

// Apache Tomcat's own jars (the binary distribution, and the `tomcat-embed` ones from
// Maven Central) are built with Ant and carry no pom.properties, but their manifest says
// what they are, at a release number the whole server shares: "Apache Tomcat" from the
// Apache Software Foundation, or, in the API jars (`servlet-api.jar`, `el-api.jar`...) that
// name the Jakarta specification instead, an OSGi name `org.apache.tomcat-<jar>` and a
// bundle version. A release has three numbers, and a milestone ends in "-M5" (Tomcat 9
// wrote ".M5"). A vendor's build with its own suffix does not match: it is left for the
// system's package manager to list.
const TOMCAT_VERSION = /^\d{1,3}\.\d{1,3}\.\d{1,4}(?:[.-]M\d{1,3})?$/;
// `org.apache.tomcat-catalina`, and `org.apache.tomcat.jdbc` for the pool. Only releases 7
// to 12 count here: the Tomcat Native library has an OSGi name of the same shape and a
// release number of its own (1.3.x), which is not the server's.
const TOMCAT_BUNDLE = /^org\.apache\.tomcat[.-][\w.-]{1,60}$/;
const TOMCAT_RELEASES = /^(?:[7-9]|1[0-2])\./;

export function tomcatFromManifest(text: string): Pkg | null {
  const main = parseManifest(text);
  const titled = main.get('implementation-vendor') === 'Apache Software Foundation'
    && /^Apache Tomcat(?: Bootstrap)?$/.test(main.get('implementation-title') ?? '');
  const bundled = TOMCAT_BUNDLE.test(main.get('bundle-symbolicname') ?? '') && TOMCAT_RELEASES.test(main.get('bundle-version') ?? '');
  const version = (titled && main.get('implementation-version')) || (bundled && main.get('bundle-version')) || '';
  return TOMCAT_VERSION.test(version) ? { kind: 'maven', name: TOMCAT_SERVER, version } : null;
}

interface Budget { left: number }

async function read(bytes: Uint8Array, depth: number, budget: Budget, name: string | null): Promise<Pkg[] | null> {
  const entries = readZipDirectory(bytes, (name) => POM_PROPERTIES.test(name) || MANIFEST.test(name) || (depth < MAX_DEPTH && JAVA_ARCHIVE.test(name)));
  if (!entries) return null;
  const found = new Map<string, Pkg>();
  const add = (pkg: Pkg) => { if (!found.has(`${pkg.name}\0${pkg.version}`)) found.set(`${pkg.name}\0${pkg.version}`, pkg); };
  let nested = false;
  let manifest: (typeof entries)[number] | null = null;
  for (const entry of entries) {
    if (MANIFEST.test(entry.name)) {
      manifest = entry;
      continue;
    }
    if (POM_PROPERTIES.test(entry.name)) {
      const data = await readZipEntry(bytes, entry, MAX_PROPERTIES);
      const pkg = data && parsePomProperties(decoder.decode(data), entry.name);
      if (pkg) add(pkg);
      continue;
    }
    nested = true;
    if (entry.size > MAX_NESTED || entry.size > budget.left) continue;
    budget.left -= entry.size;
    const data = await readZipEntry(bytes, entry, MAX_NESTED);
    for (const pkg of (data && (await read(data, depth + 1, budget, entry.name))) || []) add(pkg);
  }
  // An archive with no Maven descriptor that holds no other archive is a library built
  // without Maven (a fat JAR or a WAR is an application, and its libraries are the ones
  // inside). Tomcat's jars say what they are in the manifest; for the rest, the file name
  // is all there is. A file the caller gave no name (the system's own) is neither.
  if (!found.size && !nested && name) {
    const data = manifest && (await readZipEntry(bytes, manifest, MAX_MANIFEST));
    const tomcat = data && tomcatFromManifest(decoder.decode(data));
    const guess = tomcat ?? guessFromName(name);
    if (guess) add(guess);
  }
  return [...found.values()];
}

// The artifacts an archive and the archives inside it say they are, each once, or
// null when the bytes are not an archive. A library with no descriptor is named by
// its file name (`name`, which the caller leaves out for files it does not want
// guessed) and the nested ones by theirs, each marked `inferred`. An empty list is an
// archive that says nothing and whose name gives no version.
export const readJavaArchive = (bytes: Uint8Array, name: string | null = null): Promise<Pkg[] | null> => read(bytes, 0, { left: MAX_TOTAL }, name);
