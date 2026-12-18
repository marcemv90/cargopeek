// The optional cache of the self-hosted server: manifests and blobs the gateway read by
// digest, kept in a directory so the next visit does not download them again. Turned on by
// CARGOPEEK_CACHE_DIR; without it nothing is written anywhere. See
// docs/self-hosting/cache.md.
//
// A digest names its content, so an entry never goes stale and is checked before it is kept:
// what is written is the bytes that hash to the digest asked for, or nothing. The gateway
// decides what may be stored (api/registry.ts, `cacheSpace`); this file only keeps it.
import { createHash, randomBytes } from 'node:crypto';
import { createWriteStream, lstatSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import type { WriteStream } from 'node:fs';
import { mkdir, open, rename, unlink, utimes } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { finished, Readable, Transform } from 'node:stream';
import type { BlobCache } from '../api/registry.ts';

const DIGEST = /^sha256:([a-f0-9]{64})$/;
// "public" or "registry-<16 hex>": a directory name the gateway made, checked again here.
const SPACE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const TMP = 'tmp';
// A temporary file this old belongs to a download that died with its server.
const STALE_MS = 60 * 60 * 1000;
const DEFAULT_MAX = 10 * 1024 ** 3;

interface Entry { path: string; size: number }

export interface DiskCacheOptions {
  dir: string;
  // Bytes to keep at most, least recently used first out; null keeps everything.
  maxBytes: number | null;
  log?: (line: string) => void;
}

export const formatBytes = (bytes: number): string => {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${unit === 0 ? value : value.toFixed(value < 10 ? 2 : 1)} ${units[unit]}`;
};

// "10GB", "500 MB", "2GiB", "1.5G", "1048576": powers of 1024. "unlimited" keeps everything.
export function parseSize(value: string, name = 'CARGOPEEK_CACHE_MAX_SIZE'): number | null {
  const text = value.trim().toLowerCase();
  if (text === 'unlimited') return null;
  const match = /^(\d+(?:\.\d+)?)\s*([kmgt]?)(?:i?b)?$/.exec(text);
  const bytes = match ? Math.floor(Number(match[1]) * 1024 ** (match[2] ? 'kmgt'.indexOf(match[2]) + 1 : 0)) : 0;
  if (!match || !Number.isSafeInteger(bytes) || bytes < 1) throw new Error(`${name} must be a size such as 10GB or 500MB, or "unlimited"`);
  return bytes;
}

export class DiskCache implements BlobCache {
  readonly dir: string;
  readonly maxBytes: number | null;
  private readonly log: (line: string) => void;
  // Least recently used first: a hit moves its entry to the end, and the oldest go first.
  private readonly index = new Map<string, Entry>();
  private readonly writing = new Set<string>();
  private bytes = 0;

  constructor({ dir, maxBytes, log = () => {} }: DiskCacheOptions) {
    this.dir = resolve(dir);
    this.maxBytes = maxBytes;
    this.log = log;
    try {
      // Not one recursive call: on a read-only file system that reports ENOENT, which hides the cause.
      mkdirSync(this.dir, { recursive: true });
      try { mkdirSync(join(this.dir, TMP)); } catch (err) { if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err; }
      // Fail at start, not on the first download, when the directory cannot be written.
      const probe = join(this.dir, TMP, `probe-${randomBytes(6).toString('hex')}`);
      writeFileSync(probe, '');
      rmSync(probe);
    } catch (err) {
      throw new Error(`Cannot write to CARGOPEEK_CACHE_DIR ${this.dir} (${(err as NodeJS.ErrnoException).code ?? 'error'}): the user that runs the server needs write access to it`);
    }
    this.scan();
  }

  get entries(): number { return this.index.size; }
  get size(): number { return this.bytes; }

  // Reads what is there from an earlier run, oldest use first, and clears dead temporary files.
  private scan(): void {
    const found: { key: string; entry: Entry; time: number }[] = [];
    const list = (path: string): string[] => { try { return readdirSync(path); } catch { return []; } };
    for (const space of list(this.dir)) {
      if (!SPACE.test(space)) continue;
      for (const shard of list(join(this.dir, space))) {
        if (!/^[a-f0-9]{2}$/.test(shard)) continue;
        for (const name of list(join(this.dir, space, shard))) {
          if (!/^[a-f0-9]{64}$/.test(name) || !name.startsWith(shard)) continue;
          const path = join(this.dir, space, shard, name);
          try {
            // A link is not something this server made: left alone, never served.
            const info = lstatSync(path);
            if (info.isFile()) found.push({ key: `${space}/${name}`, entry: { path, size: info.size }, time: info.mtimeMs });
          } catch { /* gone meanwhile */ }
        }
      }
    }
    found.sort((a, b) => a.time - b.time);
    for (const { key, entry } of found) { this.index.set(key, entry); this.bytes += entry.size; }
    for (const name of list(join(this.dir, TMP))) {
      const path = join(this.dir, TMP, name);
      try { if (Date.now() - lstatSync(path).mtimeMs > STALE_MS) rmSync(path, { force: true }); } catch { /* gone */ }
    }
    this.prune();
  }

  private keyOf(space: string, digest: string): { key: string; hex: string } | null {
    const hex = DIGEST.exec(digest)?.[1];
    return hex && SPACE.test(space) ? { key: `${space}/${hex}`, hex } : null;
  }

  async open(space: string, digest: string): Promise<{ stream: Readable; size: number } | null> {
    const id = this.keyOf(space, digest);
    const entry = id && this.index.get(id.key);
    if (!id || !entry) return null;
    let handle;
    try { handle = await open(entry.path, 'r'); } catch {
      // Removed from under us: forget it, the next read stores it again.
      this.drop(id.key, entry);
      return null;
    }
    if (this.index.get(id.key) === entry) { this.index.delete(id.key); this.index.set(id.key, entry); }
    // The file's own time keeps the order across restarts.
    const now = new Date();
    utimes(entry.path, now, now).catch(() => {});
    return { stream: handle.createReadStream(), size: entry.size };
  }

  store(space: string, digest: string, size: number | null): Transform | null {
    const id = this.keyOf(space, digest);
    if (!id || this.index.has(id.key) || this.writing.has(id.key)) return null;
    if (this.maxBytes !== null && size !== null && size > this.maxBytes) return null;
    const tmp = join(this.dir, TMP, `${randomBytes(8).toString('hex')}.part`);
    let file: WriteStream;
    try { file = createWriteStream(tmp, { flags: 'wx', mode: 0o600 }); } catch { return null; }
    this.writing.add(id.key);
    const target = join(this.dir, space, id.hex.slice(0, 2), id.hex);
    return new Tee({
      file,
      tmp,
      hex: id.hex,
      expected: size,
      keep: async (bytes) => {
        await mkdir(join(this.dir, space, id.hex.slice(0, 2)), { recursive: true });
        await rename(tmp, target);
        this.drop(id.key);
        this.index.set(id.key, { path: target, size: bytes });
        this.bytes += bytes;
        this.prune();
      },
      end: () => { this.writing.delete(id.key); },
      why: (reason) => this.log(`cache: not kept ${space}/${id.hex.slice(0, 12)}: ${reason}`),
    });
  }

  private drop(key: string, only?: Entry): void {
    const entry = this.index.get(key);
    if (!entry || (only && entry !== only)) return;
    this.index.delete(key);
    this.bytes -= entry.size;
  }

  // Over the limit: the entries used least recently go first.
  private prune(): void {
    if (this.maxBytes === null) return;
    for (const [key, entry] of this.index) {
      if (this.bytes <= this.maxBytes) break;
      this.index.delete(key);
      this.bytes -= entry.size;
      unlink(entry.path).catch(() => {});
    }
  }
}

// Passes the bytes on while writing them to a temporary file and hashing them. At the end the
// file becomes the entry only if the hash is the digest asked for. A failure to write is not the
// download's: the bytes still go on.
interface TeeOptions {
  file: WriteStream;
  tmp: string;
  hex: string;
  // The Content-Length the registry gave, when it gave one.
  expected: number | null;
  // Moves the finished file into place.
  keep: (bytes: number) => Promise<void>;
  // Called once, when the temporary file is settled one way or the other.
  end: () => void;
  why: (reason: string) => void;
}

class Tee extends Transform {
  private readonly hash = createHash('sha256');
  private readonly options: TeeOptions;
  private bytes = 0;
  private file: WriteStream | null;
  private release: (() => void) | undefined;
  private kept = false;

  constructor(options: TeeOptions) {
    super();
    this.options = options;
    this.file = options.file;
    options.file.on('error', () => {
      this.file = null;
      this.free();
    });
  }

  private free(): void {
    const next = this.release;
    this.release = undefined;
    next?.();
  }

  _transform(chunk: Buffer, _encoding: BufferEncoding, callback: (error?: Error | null, data?: Buffer) => void): void {
    this.hash.update(chunk);
    this.bytes += chunk.length;
    if (!this.file) return callback(null, chunk);
    // Wait for the disk when it is behind, so memory does not grow while the page reads slowly.
    if (this.file.write(chunk)) return callback(null, chunk);
    this.release = () => callback(null, chunk);
    this.file.once('drain', () => this.free());
  }

  _flush(callback: (error?: Error | null) => void): void {
    const file = this.file;
    this.file = null;
    this.finish(file).then(() => callback(), () => callback());
  }

  private async finish(file: WriteStream | null): Promise<void> {
    const { tmp, hex, expected, keep, end, why } = this.options;
    try {
      if (!file) return why('the file could not be written');
      await new Promise<void>((done, fail) => { finished(file, (err) => (err ? fail(err) : done())); file.end(); });
      if (expected !== null && this.bytes !== expected) return why('the size differs from the Content-Length');
      if (this.hash.digest('hex') !== hex) return why('what the registry sent does not match its digest');
      await keep(this.bytes);
      this.kept = true;
    } catch (err) {
      why(`could not store it (${(err as NodeJS.ErrnoException).code ?? 'error'})`);
    } finally {
      if (!this.kept) await unlink(tmp).catch(() => {});
      end();
    }
  }

  _destroy(error: Error | null, callback: (error?: Error | null) => void): void {
    // The page went away, or the registry did: nothing partial stays. (A stream that ended
    // has settled its file already, and `file` is null here.)
    const file = this.file;
    this.file = null;
    this.free();
    if (file) {
      const settle = () => { unlink(this.options.tmp).catch(() => {}).finally(() => this.options.end()); };
      // The file may still be opening: remove it once it is closed.
      if (file.closed) settle();
      else { file.once('close', settle); file.destroy(); }
    }
    callback(error);
  }
}

// The cache the environment asks for, or undefined (the default: nothing is written).
export function cacheFromEnv(env: Record<string, string | undefined>, log?: (line: string) => void): DiskCache | undefined {
  const dir = env.CARGOPEEK_CACHE_DIR?.trim();
  const size = env.CARGOPEEK_CACHE_MAX_SIZE?.trim();
  if (!dir) {
    if (size) throw new Error('CARGOPEEK_CACHE_MAX_SIZE is set but CARGOPEEK_CACHE_DIR is not: the cache is off without a directory');
    return undefined;
  }
  return new DiskCache({ dir, maxBytes: size ? parseSize(size) : DEFAULT_MAX, log });
}
