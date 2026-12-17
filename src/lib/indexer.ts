// Reads one layer's tar stream into an IndexResult. Runs in the layer worker;
// it is a module of its own so the tests can feed it a tar without a worker.
import { parseApkInstalled, parseDpkgStatus, parseNpmManifest, parsePythonInfo, pythonSource, sourceKind } from './packages';
import type { PackageSource } from './packages';
import type { IndexResult } from './protocol';
import { wantsHash } from './relevance';
import { parseRpmDatabase } from './rpm';
import { isNoise, scanFile, shouldScanContent } from './secrets';
import { sha256 } from './sha256';
import { readTar } from './tar';

// /etc/passwd and /etc/group are small. Anything bigger is not read.
const MAX_ACCOUNTS = 256 << 10;
const MAX_OS_RELEASE = 64 << 10;
// A package.json larger than this is not a manifest of an installed package.
const MAX_MANIFEST = 1 << 20;
// The dpkg database of a large image is a few megabytes, and the rpm one a few
// tens at most (a Berkeley DB file keeps free pages after a package is removed).
const MAX_DATABASE = 64 << 20;
// Hits kept for one layer. A layer that is a pile of keys is not worth more.
const MAX_SECRETS = 2000;

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

// First 96 bits of the SHA-256, in hex. It tells whether two files are the same,
// nothing else: the content cannot be recovered from it. `crypto.subtle` only
// exists in a secure context, so a page served over plain HTTP from an internal
// host falls back to the JavaScript version (same digest).
export async function contentHash(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  const digest = subtle ? new Uint8Array(await subtle.digest('SHA-256', bytes as BufferSource)) : sha256(bytes);
  let hex = '';
  for (let i = 0; i < 12; i++) hex += digest[i].toString(16).padStart(2, '0');
  return hex;
}

export async function indexLayerStream(stream: ReadableStream<Uint8Array>): Promise<IndexResult> {
  const result: IndexResult = { entries: [], passwd: null, group: null, osRelease: null, packages: [], secrets: [] };
  const python = new Set<string>();
  // /etc/os-release is usually a link to /usr/lib/os-release. When both are
  // regular files, /etc wins.
  let osEtc: string | null = null;
  let osUsr: string | null = null;

  await readTar(stream, async (entry, readContent) => {
    result.entries.push(entry);

    const info = pythonSource(entry.path);
    if (info && !python.has(info)) {
      python.add(info);
      const pkg = parsePythonInfo(info);
      if (pkg) result.packages.push({ path: info, packages: [pkg] });
    }

    if (entry.type !== 'file') return;
    const accounts = entry.size <= MAX_ACCOUNTS && (entry.path === 'etc/passwd' || entry.path === 'etc/group');
    const kind = sourceKind(entry.path);
    const limit = kind === 'os-release' ? MAX_OS_RELEASE : kind === 'npm' ? MAX_MANIFEST : MAX_DATABASE;
    const packages = kind !== null && entry.size <= limit;
    const secrets = result.secrets.length < MAX_SECRETS && shouldScanContent(entry.path, entry.size);
    const hashed = wantsHash(entry.path, entry.mode, entry.size);
    if (!accounts && !packages && !secrets && !hashed) {
      // A file read by nobody still tells by its name (an `id_rsa`).
      if (!isNoise(entry.path)) result.secrets.push(...scanFile(entry.path, null));
      return;
    }

    // A file is read once and used by everyone who wants it.
    const bytes = await readContent();
    if (hashed) entry.hash = await contentHash(bytes);
    if (secrets) result.secrets.push(...scanFile(entry.path, bytes));
    else if (!isNoise(entry.path)) result.secrets.push(...scanFile(entry.path, null));
    if (accounts) {
      const content = text(bytes);
      if (entry.path === 'etc/passwd') result.passwd = content;
      else result.group = content;
    }
    if (!packages) return;
    if (kind === 'rpm') {
      // Binary, not text.
      const { packages: list, unsupported } = parseRpmDatabase(bytes);
      result.packages.push(unsupported ? { path: entry.path, packages: list, unsupported } : { path: entry.path, packages: list });
      return;
    }
    const content = text(bytes);
    if (kind === 'os-release') {
      if (entry.path.startsWith('etc/')) osEtc = content;
      else osUsr = content;
      return;
    }
    let source: PackageSource;
    if (kind === 'npm') {
      const pkg = parseNpmManifest(content);
      if (!pkg) return;
      source = { path: entry.path, packages: [pkg] };
    } else {
      source = { path: entry.path, packages: kind === 'dpkg' ? parseDpkgStatus(content) : parseApkInstalled(content) };
    }
    result.packages.push(source);
  });
  result.osRelease = osEtc ?? osUsr;
  return result;
}
