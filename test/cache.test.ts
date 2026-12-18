import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, test } from 'vitest';
import { cacheSpace, handleRequest, LOGIN_HEADER, parseAuth, parseTrusted, policyFromEnv, STRICT } from '../api/registry';
import type { Policy } from '../api/registry';
import { createApp } from '../server/app';
import { cacheFromEnv, DiskCache, formatBytes, parseSize } from '../server/cache';

const digestOf = (data: Buffer | string) => `sha256:${createHash('sha256').update(data).digest('hex')}`;
const fresh = () => mkdtempSync(join(tmpdir(), 'cache-'));
const dirs: string[] = [];
const newDir = () => { const dir = fresh(); dirs.push(dir); return dir; };
const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((done) => { s.closeAllConnections(); s.close(() => done()); })));
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

// Pushes bytes through the stream `store` gave, the way the gateway does, and returns what came out.
async function through(cache: DiskCache, space: string, digest: string, data: Buffer, size: number | null = data.length): Promise<Buffer | null> {
  const tee = cache.store(space, digest, size);
  if (!tee) return null;
  Readable.from([data.subarray(0, Math.ceil(data.length / 2)), data.subarray(Math.ceil(data.length / 2))]).pipe(tee);
  const out: Buffer[] = [];
  for await (const chunk of tee) out.push(chunk as Buffer);
  return Buffer.concat(out);
}
async function read(cache: DiskCache, space: string, digest: string): Promise<Buffer | null> {
  const hit = await cache.open(space, digest);
  if (!hit) return null;
  const out: Buffer[] = [];
  for await (const chunk of hit.stream) out.push(chunk as Buffer);
  const data = Buffer.concat(out);
  expect(data.length).toBe(hit.size);
  return data;
}
const files = (dir: string, space = 'public') => {
  const found: string[] = [];
  const walk = (path: string) => { for (const name of readdirSync(path)) { const next = join(path, name); statSync(next).isDirectory() ? walk(next) : found.push(next); } };
  if (existsSync(join(dir, space))) walk(join(dir, space));
  return found;
};

describe('the size setting', () => {
  test('reads sizes in powers of 1024, or unlimited', () => {
    expect(parseSize('10GB')).toBe(10 * 1024 ** 3);
    expect(parseSize('500 mb')).toBe(500 * 1024 ** 2);
    expect(parseSize('2GiB')).toBe(2 * 1024 ** 3);
    expect(parseSize('1.5g')).toBe(1.5 * 1024 ** 3);
    expect(parseSize('64k')).toBe(64 * 1024);
    expect(parseSize('1048576')).toBe(1048576);
    expect(parseSize('2tb')).toBe(2 * 1024 ** 4);
    expect(parseSize(' Unlimited ')).toBeNull();
  });

  test('refuses what it cannot read, and says which setting', () => {
    for (const bad of ['', '0', '0GB', '-5GB', 'ten', '5 parsecs', '1e3', '10GB extra', '99999999999999999999TB']) {
      expect(() => parseSize(bad), bad).toThrow(/CARGOPEEK_CACHE_MAX_SIZE/);
    }
  });

  test('says sizes in words', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1536)).toBe('1.50 KB');
    expect(formatBytes(10 * 1024 ** 3)).toBe('10.0 GB');
  });

  test('is off unless a directory is named', () => {
    expect(cacheFromEnv({})).toBeUndefined();
    expect(cacheFromEnv({ CARGOPEEK_CACHE_DIR: '  ' })).toBeUndefined();
    // A size alone is a mistake worth stopping for: the person thinks the cache is on.
    expect(() => cacheFromEnv({ CARGOPEEK_CACHE_MAX_SIZE: '1GB' })).toThrow(/CARGOPEEK_CACHE_DIR/);
    const cache = cacheFromEnv({ CARGOPEEK_CACHE_DIR: newDir() })!;
    expect(cache.maxBytes).toBe(10 * 1024 ** 3);
    expect(cacheFromEnv({ CARGOPEEK_CACHE_DIR: newDir(), CARGOPEEK_CACHE_MAX_SIZE: 'unlimited' })!.maxBytes).toBeNull();
    expect(() => cacheFromEnv({ CARGOPEEK_CACHE_DIR: newDir(), CARGOPEEK_CACHE_MAX_SIZE: 'lots' })).toThrow(/CARGOPEEK_CACHE_MAX_SIZE/);
  });

  test('the environment alone never gives the gateway a cache', () => {
    expect(policyFromEnv({ CARGOPEEK_CACHE_DIR: '/somewhere' }).cache).toBeUndefined();
  });

  test('stops at start when the directory cannot be written', () => {
    const blocker = join(newDir(), 'file');
    writeFileSync(blocker, 'x');
    expect(() => new DiskCache({ dir: join(blocker, 'inside'), maxBytes: null })).toThrow(/Cannot write to CARGOPEEK_CACHE_DIR/);
  });
});

describe('the cache on disk', () => {
  const layer = Buffer.from('layer-bytes-'.repeat(1000));
  const DIGEST = digestOf(layer);

  test('keeps what hashes to its digest and gives it back', async () => {
    const dir = newDir();
    const cache = new DiskCache({ dir, maxBytes: null });
    expect(await read(cache, 'public', DIGEST)).toBeNull();
    expect(await through(cache, 'public', DIGEST, layer)).toEqual(layer);
    expect(await read(cache, 'public', DIGEST)).toEqual(layer);
    expect(cache.entries).toBe(1);
    expect(cache.size).toBe(layer.length);
    // Spread over folders by the first two characters of the hash, and nothing is left half written.
    const hex = DIGEST.slice(7);
    expect(files(dir)).toEqual([join(dir, 'public', hex.slice(0, 2), hex)]);
    expect(readdirSync(join(dir, 'tmp'))).toEqual([]);
  });

  test('does not keep bytes that are not the digest, and still passes them on', async () => {
    const dir = newDir();
    const lines: string[] = [];
    const cache = new DiskCache({ dir, maxBytes: null, log: (l) => lines.push(l) });
    const forged = Buffer.from('something else');
    expect(await through(cache, 'public', DIGEST, forged)).toEqual(forged);
    expect(await read(cache, 'public', DIGEST)).toBeNull();
    expect(files(dir)).toEqual([]);
    expect(readdirSync(join(dir, 'tmp'))).toEqual([]);
    expect(lines.join('\n')).toContain('does not match its digest');
    // Nor a download that was cut short.
    expect(await through(cache, 'public', DIGEST, layer.subarray(0, 10), layer.length)).toEqual(layer.subarray(0, 10));
    expect(cache.entries).toBe(0);
  });

  test('keeps one copy, and only one download at a time per digest', async () => {
    const cache = new DiskCache({ dir: newDir(), maxBytes: null });
    const first = cache.store('public', DIGEST, layer.length)!;
    expect(first).not.toBeNull();
    // Being kept by another request: this one just passes through.
    expect(cache.store('public', DIGEST, layer.length)).toBeNull();
    Readable.from([layer]).pipe(first);
    for await (const chunk of first) void chunk;
    // Kept: nothing more to do.
    expect(cache.store('public', DIGEST, layer.length)).toBeNull();
    // Another space is another entry.
    expect(await through(cache, 'registry-0123456789abcdef', DIGEST, layer)).toEqual(layer);
    expect(await read(cache, 'public', DIGEST)).toEqual(layer);
    expect(cache.entries).toBe(2);
  });

  test('keeps the spaces apart', async () => {
    const cache = new DiskCache({ dir: newDir(), maxBytes: null });
    await through(cache, 'registry-aaaaaaaaaaaaaaaa', DIGEST, layer);
    expect(await read(cache, 'public', DIGEST)).toBeNull();
    expect(await read(cache, 'registry-bbbbbbbbbbbbbbbb', DIGEST)).toBeNull();
    expect(await read(cache, 'registry-aaaaaaaaaaaaaaaa', DIGEST)).toEqual(layer);
  });

  test('takes nothing that is not a space or a digest', async () => {
    const dir = newDir();
    const cache = new DiskCache({ dir, maxBytes: null });
    for (const space of ['', '..', '../x', 'a/b', 'public/..', 'UPPER', '.hidden', 'tmp/..']) {
      expect(cache.store(space, DIGEST, null), space).toBeNull();
      expect(await cache.open(space, DIGEST), space).toBeNull();
    }
    for (const digest of ['latest', 'sha256:short', `sha256:${'A'.repeat(64)}`, `sha256:../${'a'.repeat(60)}`, `sha512:${'a'.repeat(64)}`, `${DIGEST}/../..`]) {
      expect(cache.store('public', digest, null), digest).toBeNull();
      expect(await cache.open('public', digest), digest).toBeNull();
    }
    expect(readdirSync(dir)).toEqual(['tmp']);
  });

  test('a blob bigger than the limit is not kept', async () => {
    const cache = new DiskCache({ dir: newDir(), maxBytes: 100 });
    // Said so by the registry: no file is even opened.
    expect(cache.store('public', DIGEST, layer.length)).toBeNull();
    // Not said: it is read, and goes out again.
    expect(await through(cache, 'public', DIGEST, layer, null)).toEqual(layer);
    expect(await read(cache, 'public', DIGEST)).toBeNull();
    expect(cache.size).toBe(0);
  });

  test('removes what was used least recently when the limit is passed', async () => {
    const dir = newDir();
    const blobs = ['one', 'two', 'six'].map((name) => Buffer.from(name.repeat(40)));
    const ids = blobs.map(digestOf);
    const cache = new DiskCache({ dir, maxBytes: blobs[0].length + blobs[1].length + 5 });
    await through(cache, 'public', ids[0], blobs[0]);
    await through(cache, 'public', ids[1], blobs[1]);
    // Reading the first makes the second the oldest.
    expect(await read(cache, 'public', ids[0])).toEqual(blobs[0]);
    await through(cache, 'public', ids[2], blobs[2]);
    expect(await read(cache, 'public', ids[1])).toBeNull();
    expect(await read(cache, 'public', ids[0])).toEqual(blobs[0]);
    expect(await read(cache, 'public', ids[2])).toEqual(blobs[2]);
    expect(cache.size).toBeLessThanOrEqual(cache.maxBytes!);
    await new Promise((done) => setTimeout(done, 20));
    expect(files(dir)).toHaveLength(2);
  });

  test('a restart finds what is there, in the order it was used, and clears dead downloads', async () => {
    const dir = newDir();
    const blobs = ['alpha', 'beta', 'gamma'].map((name) => Buffer.from(name.repeat(30)));
    const ids = blobs.map(digestOf);
    const first = new DiskCache({ dir, maxBytes: null });
    for (let i = 0; i < 3; i++) await through(first, 'public', ids[i], blobs[i]);
    // The oldest use is the last one stored, the newest the first one.
    const hex = (i: number) => ids[i].slice(7);
    const at = (i: number) => join(dir, 'public', hex(i).slice(0, 2), hex(i));
    utimesSync(at(2), new Date(1_000_000), new Date(1_000_000));
    utimesSync(at(1), new Date(2_000_000), new Date(2_000_000));
    writeFileSync(join(dir, 'tmp', 'old.part'), 'x');
    utimesSync(join(dir, 'tmp', 'old.part'), new Date(1_000_000), new Date(1_000_000));
    writeFileSync(join(dir, 'tmp', 'live.part'), 'x');
    // Things that are not entries are ignored, and a link is never one.
    mkdirSync(join(dir, 'public', 'zz'));
    writeFileSync(join(dir, 'public', 'notes.txt'), 'x');
    const secret = join(newDir(), 'secret');
    writeFileSync(secret, 'not ours');
    const planted = digestOf('planted').slice(7);
    mkdirSync(join(dir, 'public', planted.slice(0, 2)), { recursive: true });
    symlinkSync(secret, join(dir, 'public', planted.slice(0, 2), planted));

    const second = new DiskCache({ dir, maxBytes: blobs[0].length + blobs[1].length + 5 });
    expect(second.entries).toBe(2);
    expect(await second.open('public', digestOf('planted'))).toBeNull();
    expect(await read(second, 'public', ids[0])).toEqual(blobs[0]);
    expect(await read(second, 'public', ids[1])).toEqual(blobs[1]);
    expect(await read(second, 'public', ids[2])).toBeNull();
    expect(existsSync(join(dir, 'tmp', 'old.part'))).toBe(false);
    expect(existsSync(join(dir, 'tmp', 'live.part'))).toBe(true);
  });

  test('forgets an entry whose file was taken away', async () => {
    const dir = newDir();
    const cache = new DiskCache({ dir, maxBytes: null });
    await through(cache, 'public', DIGEST, layer);
    rmSync(files(dir)[0]);
    expect(await read(cache, 'public', DIGEST)).toBeNull();
    expect(cache.entries).toBe(0);
    expect(cache.size).toBe(0);
    // And it can be kept again.
    expect(await through(cache, 'public', DIGEST, layer)).toEqual(layer);
    expect(await read(cache, 'public', DIGEST)).toEqual(layer);
  });

  test('a download that stops half way leaves nothing and can be tried again', async () => {
    const dir = newDir();
    const cache = new DiskCache({ dir, maxBytes: null });
    const tee = cache.store('public', DIGEST, layer.length)!;
    tee.write(layer.subarray(0, 100));
    await new Promise((done) => setTimeout(done, 20));
    tee.destroy();
    await new Promise((done) => setTimeout(done, 50));
    expect(readdirSync(join(dir, 'tmp'))).toEqual([]);
    expect(cache.entries).toBe(0);
    expect(await through(cache, 'public', DIGEST, layer)).toEqual(layer);
  });

  test('a disk that fails does not fail the download', async () => {
    const dir = newDir();
    const lines: string[] = [];
    const cache = new DiskCache({ dir, maxBytes: null, log: (l) => lines.push(l) });
    rmSync(join(dir, 'tmp'), { recursive: true });
    expect(await through(cache, 'public', DIGEST, layer)).toEqual(layer);
    expect(cache.entries).toBe(0);
    expect(lines.length).toBeGreaterThan(0);
    // The setting is still valid: once the directory is back, it keeps again.
    mkdirSync(join(dir, 'tmp'));
    expect(await through(cache, 'public', DIGEST, layer)).toEqual(layer);
    expect(await read(cache, 'public', DIGEST)).toEqual(layer);
  });

  test('copes with many downloads at once, of the same digest and of different ones', async () => {
    const dir = newDir();
    const cache = new DiskCache({ dir, maxBytes: null });
    const blobs = Array.from({ length: 12 }, (_, i) => Buffer.from(`blob ${i} `.repeat(5000)));
    await Promise.all([...blobs, ...blobs].map((blob) => through(cache, 'public', digestOf(blob), blob)));
    for (const blob of blobs) expect(await read(cache, 'public', digestOf(blob))).toEqual(blob);
    expect(cache.entries).toBe(12);
    expect(readdirSync(join(dir, 'tmp'))).toEqual([]);
  });
});

describe('which part of the cache a request may use', () => {
  const at = 'https://ghcr.io';
  test('public content, read with no account, is shared', () => {
    expect(cacheSpace({ policy: STRICT, internal: false }, at)).toBe('public');
  });

  test('a private host, or an account of the operator, has a part of its own per registry', () => {
    const credential = { origin: at, realms: [], username: 'u', password: 'p' };
    const space = cacheSpace({ policy: STRICT, internal: false, credential }, at);
    expect(space).toMatch(/^registry-[0-9a-f]{16}$/);
    expect(cacheSpace({ policy: STRICT, internal: true }, at)).toBe(space);
    expect(cacheSpace({ policy: STRICT, internal: true }, 'https://ghcr.io:8443')).not.toBe(space);
    expect(cacheSpace({ policy: STRICT, internal: true }, 'http://ghcr.io')).not.toBe(space);
  });

  test('an account typed in the page never touches it', () => {
    const typed = { origin: at, realms: [], registryToken: 't', fromRequest: true };
    expect(cacheSpace({ policy: STRICT, internal: false, credential: typed }, at)).toBeNull();
    expect(cacheSpace({ policy: STRICT, internal: true, credential: typed }, at)).toBeNull();
  });
});

// A registry and the storage its blobs redirect to, on loopback, counting what each was asked.
const LAYER = Buffer.from('the-layer-of-the-image-'.repeat(2000));
const LAYER_ID = digestOf(LAYER);
const MANIFEST = Buffer.from(JSON.stringify({ schemaVersion: 2, layers: [{ digest: LAYER_ID }], marker: 'v1' }));
const MANIFEST_ID = digestOf(MANIFEST);
const NEWER = Buffer.from(JSON.stringify({ schemaVersion: 2, layers: [{ digest: LAYER_ID }], marker: 'v2' }));
const NEWER_ID = digestOf(NEWER);
const BASIC = `Basic ${Buffer.from(['ci', 'reader'].join('-') + ':' + ['pw', 'Zk93'].join('-')).toString('base64')}`;

interface Fake {
  port: number;
  storagePort: number;
  asked: string[];
  storageAsked: string[];
  // What `latest` points at now.
  tag: { body: Buffer };
  // What the storage sends for the layer.
  bytes: { body: Buffer };
  // What a manifest read by tag says its digest is: the real one, a wrong one, or nothing.
  claim: { digest: 'real' | string | null };
  // Send manifests with no Content-Length.
  chunked: { on: boolean };
}
async function fake({ needsLogin = false }: { needsLogin?: boolean } = {}): Promise<Fake> {
  const state = {} as Fake;
  state.asked = [];
  state.storageAsked = [];
  state.tag = { body: MANIFEST };
  state.bytes = { body: LAYER };
  state.claim = { digest: 'real' };
  state.chunked = { on: false };
  const listen = (handler: (req: IncomingMessage, res: ServerResponse) => void) => new Promise<number>((resolve) => {
    const server = createServer(handler);
    servers.push(server);
    server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
  });
  state.storagePort = await listen((req, res) => {
    state.storageAsked.push(`${req.method} ${req.url}`);
    res.writeHead(200, { 'content-type': 'text/html', 'content-length': String(state.bytes.body.length) });
    res.end(state.bytes.body);
  });
  state.port = await listen((req, res) => {
    state.asked.push(`${req.method} ${req.url}${req.headers.authorization ? ' (signed in)' : ''}`);
    if (needsLogin && req.headers.authorization !== BASIC) { res.writeHead(401, { 'www-authenticate': 'Basic realm="registry"' }); return void res.end(); }
    const path = req.url ?? '';
    const send = (body: Buffer, extra: Record<string, string> = {}) => {
      if (state.chunked.on) { res.writeHead(200, { 'content-type': 'text/html', ...extra }); res.write(body.subarray(0, 5)); return void res.end(body.subarray(5)); }
      res.writeHead(200, { 'content-type': 'text/html', 'content-length': String(body.length), ...extra });
      res.end(body);
    };
    if (path === '/v2/team/app/manifests/latest') {
      const said = state.claim.digest === 'real' ? digestOf(state.tag.body) : state.claim.digest;
      return send(state.tag.body, said ? { 'docker-content-digest': said } : {});
    }
    if (path === `/v2/team/app/manifests/${MANIFEST_ID}`) return send(MANIFEST, { 'docker-content-digest': MANIFEST_ID });
    if (path === `/v2/team/app/manifests/${NEWER_ID}`) return send(NEWER, { 'docker-content-digest': NEWER_ID });
    if (path === `/v2/team/app/blobs/${LAYER_ID}` && req.method === 'GET') { res.writeHead(307, { location: `http://127.0.0.1:${state.storagePort}/layer` }); return void res.end(); }
    if (path === `/v2/team/app/blobs/${LAYER_ID}` && req.method === 'HEAD') { res.writeHead(200); return void res.end(); }
    res.writeHead(404);
    res.end();
  });
  return state;
}

const trustedPolicy = (registry: Fake, cache?: DiskCache, auths: Record<string, unknown> = {}): Policy => {
  const trusted = parseTrusted(`http://127.0.0.1:${registry.port}, http://127.0.0.1:${registry.storagePort}`);
  return { ...STRICT, trusted, auth: parseAuth(JSON.stringify({ auths }), trusted), cache };
};
const ask = (policy: Policy, registry: Fake, kind: string, ref: string, headers: Record<string, string> = {}, extra: Record<string, string> = {}) =>
  handleRequest(new Request(`http://localhost/api/registry?${new URLSearchParams({ kind, registry: `127.0.0.1:${registry.port}`, repo: 'team/app', ref, ...extra })}`, { headers }), policy);

describe('the gateway with a cache', () => {
  test('reads a blob once and serves it from disk after that, without asking the registry or its storage', async () => {
    const registry = await fake();
    const cache = new DiskCache({ dir: newDir(), maxBytes: null });
    const policy = trustedPolicy(registry, cache);
    const first = await ask(policy, registry, 'blobs', LAYER_ID);
    expect(first.status).toBe(200);
    expect(first.headers.get('x-cargopeek-cache')).toBe('miss');
    expect(Buffer.from(await first.arrayBuffer())).toEqual(LAYER);
    expect(registry.storageAsked).toHaveLength(1);

    registry.asked.length = 0;
    const second = await ask(policy, registry, 'blobs', LAYER_ID);
    expect(second.status).toBe(200);
    expect(second.headers.get('x-cargopeek-cache')).toBe('hit');
    expect(Buffer.from(await second.arrayBuffer())).toEqual(LAYER);
    expect(registry.asked).toEqual([]);
    expect(registry.storageAsked).toHaveLength(1);
    // The same headers as an answer from the registry, with the length and the digest it knows.
    expect(second.headers.get('content-type')).toBe('application/octet-stream');
    expect(second.headers.get('content-disposition')).toBe('attachment');
    expect(second.headers.get('content-length')).toBe(String(LAYER.length));
    expect(second.headers.get('docker-content-digest')).toBe(LAYER_ID);
    // A private host: the answer says so, from disk too.
    expect(second.headers.get('x-cargopeek-private')).toBe('1');
  });

  test('a blob that redirects is read through the gateway, not left to the browser, when there is a cache', async () => {
    const registry = await fake();
    const cache = new DiskCache({ dir: newDir(), maxBytes: null });
    const res = await ask(trustedPolicy(registry, cache), registry, 'blobs', LAYER_ID, {}, { direct: '1' });
    expect(res.headers.get('content-type')).toBe('application/octet-stream');
    expect(Buffer.from(await res.arrayBuffer())).toEqual(LAYER);
  });

  test('never answers a tag from the cache, so a republished tag is seen at once', async () => {
    const registry = await fake();
    const cache = new DiskCache({ dir: newDir(), maxBytes: null });
    const policy = trustedPolicy(registry, cache);

    const tag = await ask(policy, registry, 'manifests', 'latest');
    expect(tag.headers.get('x-cargopeek-cache')).toBeNull();
    expect(await tag.json()).toMatchObject({ marker: 'v1' });

    // The tag is moved: the next look sees the new image, not what was seen before.
    registry.tag.body = NEWER;
    registry.asked.length = 0;
    const moved = await ask(policy, registry, 'manifests', 'latest');
    expect(await moved.json()).toMatchObject({ marker: 'v2' });
    expect(moved.headers.get('docker-content-digest')).toBe(NEWER_ID);
    expect(registry.asked).toEqual(['GET /v2/team/app/manifests/latest']);
  });

  test('keeps a manifest by its digest, also when it was read by tag, so an old build still opens', async () => {
    const registry = await fake();
    const cache = new DiskCache({ dir: newDir(), maxBytes: null });
    const policy = trustedPolicy(registry, cache);
    await (await ask(policy, registry, 'manifests', 'latest')).arrayBuffer();
    registry.tag.body = NEWER;
    await (await ask(policy, registry, 'manifests', 'latest')).arrayBuffer();
    // One entry for each build the tag pointed at, whatever the registry keeps.
    expect(cache.entries).toBe(2);

    registry.asked.length = 0;
    const old = await ask(policy, registry, 'manifests', MANIFEST_ID);
    expect(old.headers.get('x-cargopeek-cache')).toBe('hit');
    expect(old.headers.get('content-type')).toBe('application/json');
    expect(old.headers.get('docker-content-digest')).toBe(MANIFEST_ID);
    expect(await old.json()).toMatchObject({ marker: 'v1' });
    expect((await ask(policy, registry, 'manifests', NEWER_ID)).headers.get('x-cargopeek-cache')).toBe('hit');
    expect(registry.asked).toEqual([]);
  });

  test('a manifest read by digest is kept once, and the next read does not reach the registry', async () => {
    const registry = await fake();
    const cache = new DiskCache({ dir: newDir(), maxBytes: null });
    const policy = trustedPolicy(registry, cache);
    const first = await ask(policy, registry, 'manifests', MANIFEST_ID);
    expect(first.headers.get('x-cargopeek-cache')).toBe('miss');
    await first.arrayBuffer();
    registry.asked.length = 0;
    const again = await ask(policy, registry, 'manifests', MANIFEST_ID);
    expect(again.headers.get('x-cargopeek-cache')).toBe('hit');
    expect(await again.json()).toMatchObject({ marker: 'v1' });
    expect(registry.asked).toEqual([]);
    expect(cache.entries).toBe(1);
  });

  test('keeps a tag\'s manifest only when the registry names its digest and the bytes agree', async () => {
    const registry = await fake();
    const cache = new DiskCache({ dir: newDir(), maxBytes: null });
    const policy = trustedPolicy(registry, cache);
    // Names another digest than the one of the bytes.
    registry.claim.digest = NEWER_ID;
    await (await ask(policy, registry, 'manifests', 'latest')).arrayBuffer();
    // Names none, or something that is not a digest.
    registry.claim.digest = null;
    await (await ask(policy, registry, 'manifests', 'latest')).arrayBuffer();
    registry.claim.digest = 'sha1:abc';
    await (await ask(policy, registry, 'manifests', 'latest')).arrayBuffer();
    expect(cache.entries).toBe(0);
    // With no length it may be of any size, so it is not kept.
    registry.claim.digest = 'real';
    registry.chunked.on = true;
    await (await ask(policy, registry, 'manifests', 'latest')).arrayBuffer();
    expect(cache.entries).toBe(0);
    registry.chunked.on = false;
    await (await ask(policy, registry, 'manifests', 'latest')).arrayBuffer();
    expect(cache.entries).toBe(1);
  });

  test('never answers whether a repository holds a blob from the cache', async () => {
    const registry = await fake();
    const cache = new DiskCache({ dir: newDir(), maxBytes: null });
    const policy = trustedPolicy(registry, cache);
    await (await ask(policy, registry, 'blobs', LAYER_ID)).arrayBuffer();
    expect(cache.entries).toBe(1);
    registry.asked.length = 0;
    const has = await ask(policy, registry, 'has', LAYER_ID);
    expect(await has.json()).toEqual({ exists: true });
    expect(has.headers.get('x-cargopeek-cache')).toBeNull();
    expect(registry.asked).toEqual([`HEAD /v2/team/app/blobs/${LAYER_ID}`]);
    // Not the cache's business: another repository of the registry that lacks the blob says so.
    const other = await handleRequest(new Request(`http://localhost/api/registry?${new URLSearchParams({ kind: 'has', registry: `127.0.0.1:${registry.port}`, repo: 'team/other', ref: LAYER_ID })}`), policy);
    expect(await other.json()).toEqual({ exists: false });
  });

  test('keeps nothing that does not hash to its digest', async () => {
    const registry = await fake();
    registry.bytes.body = Buffer.from('not the layer');
    const cache = new DiskCache({ dir: newDir(), maxBytes: null });
    const policy = trustedPolicy(registry, cache);
    const res = await ask(policy, registry, 'blobs', LAYER_ID);
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer())).toEqual(Buffer.from('not the layer'));
    expect(cache.entries).toBe(0);
    registry.bytes.body = LAYER;
    const good = await ask(policy, registry, 'blobs', LAYER_ID);
    expect(good.headers.get('x-cargopeek-cache')).toBe('miss');
    await good.arrayBuffer();
    expect(cache.entries).toBe(1);
  });

  test('a registry that is down, or does not have it, is not hidden by the cache', async () => {
    const registry = await fake();
    const cache = new DiskCache({ dir: newDir(), maxBytes: null });
    const policy = trustedPolicy(registry, cache);
    const missing = await ask(policy, registry, 'blobs', digestOf('nothing'));
    expect(missing.status).toBe(404);
    expect(cache.entries).toBe(0);
  });

  test('an account typed in the page neither fills the cache nor reads from it', async () => {
    const registry = await fake();
    const cache = new DiskCache({ dir: newDir(), maxBytes: null });
    const policy = trustedPolicy(registry, cache);
    // Someone else read the layer, with no account: it is in the cache.
    await (await ask(policy, registry, 'blobs', LAYER_ID)).arrayBuffer();
    expect(cache.entries).toBe(1);
    registry.asked.length = 0;
    const typed = await ask(policy, registry, 'blobs', LAYER_ID, { [LOGIN_HEADER]: BASIC });
    expect(typed.status).toBe(200);
    expect(typed.headers.get('x-cargopeek-cache')).toBeNull();
    expect(typed.headers.get('cache-control')).toBe('public, max-age=86400, s-maxage=31536000');
    await typed.arrayBuffer();
    // The registry was asked: what the account may read is the registry's to say.
    expect(registry.asked).toEqual([`GET /v2/team/app/blobs/${LAYER_ID}`]);

    // And what it reads is not kept: an empty cache stays empty.
    const empty = new DiskCache({ dir: newDir(), maxBytes: null });
    const closed = await fake({ needsLogin: true });
    const signedIn = await ask(trustedPolicy(closed, empty), closed, 'blobs', LAYER_ID, { [LOGIN_HEADER]: BASIC });
    expect(signedIn.status).toBe(200);
    expect(signedIn.headers.get('cache-control')).toBe('private, no-store');
    expect(Buffer.from(await signedIn.arrayBuffer())).toEqual(LAYER);
    expect(empty.entries).toBe(0);
    const manifest = await ask(trustedPolicy(closed, empty), closed, 'manifests', MANIFEST_ID, { [LOGIN_HEADER]: BASIC });
    await manifest.arrayBuffer();
    const byTag = await ask(trustedPolicy(closed, empty), closed, 'manifests', 'latest', { [LOGIN_HEADER]: BASIC });
    await byTag.arrayBuffer();
    expect(empty.entries).toBe(0);
  });

  test('what the operator\'s account reads is kept for that registry only, and stays private', async () => {
    const closed = await fake({ needsLogin: true });
    const cache = new DiskCache({ dir: newDir(), maxBytes: null });
    const [user, password] = Buffer.from(BASIC.slice(6), 'base64').toString().split(':');
    const policy = trustedPolicy(closed, cache, { [`http://127.0.0.1:${closed.port}`]: { username: user, password } });
    const first = await ask(policy, closed, 'blobs', LAYER_ID);
    expect(first.headers.get('x-cargopeek-cache')).toBe('miss');
    expect(first.headers.get('cache-control')).toBe('private, max-age=86400');
    await first.arrayBuffer();
    expect(cache.entries).toBe(1);
    expect(files(cache.dir, 'public')).toEqual([]);

    closed.asked.length = 0;
    const second = await ask(policy, closed, 'blobs', LAYER_ID);
    expect(second.headers.get('x-cargopeek-cache')).toBe('hit');
    expect(second.headers.get('cache-control')).toBe('private, max-age=86400');
    expect(second.headers.get('x-cargopeek-private')).toBe('1');
    expect(Buffer.from(await second.arrayBuffer())).toEqual(LAYER);
    expect(closed.asked).toEqual([]);

    // Another registry, same digest: nothing to be had from it.
    const other = await fake();
    const there = await ask(trustedPolicy(other, cache), other, 'blobs', LAYER_ID);
    expect(there.headers.get('x-cargopeek-cache')).toBe('miss');
    await there.arrayBuffer();
    expect(other.storageAsked).toHaveLength(1);
  });

  test('without a cache nothing changes: no header, nothing written, the browser still gets the address of the storage', async () => {
    const registry = await fake();
    const policy = trustedPolicy(registry);
    const res = await ask(policy, registry, 'blobs', LAYER_ID);
    expect(res.headers.get('x-cargopeek-cache')).toBeNull();
    expect(Buffer.from(await res.arrayBuffer())).toEqual(LAYER);
    await ask(policy, registry, 'blobs', LAYER_ID).then((r) => r.arrayBuffer());
    expect(registry.storageAsked).toHaveLength(2);
  });

  test('a cache that fails to read is not an error: the registry is asked', async () => {
    const registry = await fake();
    const broken = { open: () => Promise.reject(new Error('disk gone')), store: () => null };
    const res = await ask({ ...trustedPolicy(registry), cache: broken }, registry, 'blobs', LAYER_ID);
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer())).toEqual(LAYER);
  });

  test('the server says in its log what came from disk', async () => {
    const registry = await fake();
    const lines: string[] = [];
    const cache = new DiskCache({ dir: newDir(), maxBytes: null, log: (l) => lines.push(l) });
    const app = createApp({ dist: newDir(), headers: {}, policy: trustedPolicy(registry, cache), log: (l) => lines.push(l) });
    servers.push(app);
    const base = await new Promise<string>((resolve) => app.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(app.address() as AddressInfo).port}`)));
    const url = `${base}/api/registry?${new URLSearchParams({ kind: 'blobs', registry: `127.0.0.1:${registry.port}`, repo: 'team/app', ref: LAYER_ID })}`;
    expect(Buffer.from(await (await fetch(url)).arrayBuffer())).toEqual(LAYER);
    // Over HTTP the page has every byte a moment before the copy is moved into place.
    for (let i = 0; i < 100 && !cache.entries; i++) await new Promise((done) => setTimeout(done, 10));
    expect(Buffer.from(await (await fetch(url)).arrayBuffer())).toEqual(LAYER);
    expect(lines.filter((l) => l.endsWith('cache miss'))).toHaveLength(1);
    expect(lines.filter((l) => l.endsWith('cache hit'))).toHaveLength(1);
    expect(readFileSync(files(cache.dir, readdirSync(cache.dir).find((d) => d.startsWith('registry-'))!)[0])).toEqual(LAYER);
  });
});
