// The Maven artifacts inside a Java archive. Maven writes
// META-INF/maven/<groupId>/<artifactId>/pom.properties into every JAR it builds,
// and a fat JAR, a WAR or an EAR carries the JARs of its dependencies, so one file
// can list hundreds of libraries. A shaded JAR keeps the properties of what it
// absorbed, which is how a vulnerable copy inside another library shows up.
import type { Pkg } from './packages';
import { readZipDirectory, readZipEntry } from './zip';

// What counts as an archive worth opening: the extensions Java tools write.
export const JAVA_ARCHIVE = /\.(?:jar|war|ear|hpi|jpi|kar|nar|sar|par)$/i;
const POM_PROPERTIES = /^(?:.*\/)?META-INF\/maven\/([^/]+)\/([^/]+)\/pom\.properties$/;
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

interface Budget { left: number }

async function read(bytes: Uint8Array, depth: number, budget: Budget): Promise<Pkg[] | null> {
  const entries = readZipDirectory(bytes, (name) => POM_PROPERTIES.test(name) || (depth < MAX_DEPTH && JAVA_ARCHIVE.test(name)));
  if (!entries) return null;
  const found = new Map<string, Pkg>();
  const add = (pkg: Pkg) => { if (!found.has(`${pkg.name}\0${pkg.version}`)) found.set(`${pkg.name}\0${pkg.version}`, pkg); };
  for (const entry of entries) {
    if (POM_PROPERTIES.test(entry.name)) {
      const data = await readZipEntry(bytes, entry, MAX_PROPERTIES);
      const pkg = data && parsePomProperties(decoder.decode(data), entry.name);
      if (pkg) add(pkg);
      continue;
    }
    if (entry.size > MAX_NESTED || entry.size > budget.left) continue;
    budget.left -= entry.size;
    const data = await readZipEntry(bytes, entry, MAX_NESTED);
    for (const pkg of (data && (await read(data, depth + 1, budget))) || []) add(pkg);
  }
  return [...found.values()];
}

// The artifacts an archive and the archives inside it say they are, each once, or
// null when the bytes are not an archive. An empty list is an archive that says
// nothing: built without Maven, or with the descriptor left out.
export const readJavaArchive = (bytes: Uint8Array): Promise<Pkg[] | null> => read(bytes, 0, { left: MAX_TOTAL });
