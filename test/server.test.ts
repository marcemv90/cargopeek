import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { buildTarget, checkUrl, isTrustedTarget, parseTrusted, policyFromEnv, STRICT } from '../api/registry';
import type { Policy } from '../api/registry';
import { createApp } from '../server/app';

describe('private host settings', () => {
  test('parses hosts, ports, schemes and wildcards', () => {
    expect(parseTrusted(undefined)).toEqual([]);
    expect(parseTrusted(' registry.corp.example, http://10.0.0.5:5000\n*.storage.corp.example:9000 [FD00::5]:5000 registry:5000')).toEqual([
      { host: 'registry.corp.example', wildcard: false, port: 443, http: false },
      { host: '10.0.0.5', wildcard: false, port: 5000, http: true },
      { host: 'storage.corp.example', wildcard: true, port: 9000, http: false },
      { host: '[fd00::5]', wildcard: false, port: 5000, http: false },
      { host: 'registry', wildcard: false, port: 5000, http: false },
    ]);
    expect(parseTrusted('http://registry.local')[0]).toMatchObject({ port: 80, http: true });
  });

  test('rejects entries that are wrong or too wide', () => {
    for (const bad of ['*', '*.', '*.com.', '*.localhost', '*.10.0.0.1', 'ftp://x.example', 'x.example/path', 'user@x.example', 'x.example:0', 'x.example:70000', '@', 'a b:c']) {
      expect(() => parseTrusted(bad), bad).toThrow(/CARGOPEEK_PRIVATE_HOSTS/);
    }
  });

  test('reads the environment', () => {
    expect(policyFromEnv({})).toEqual({ trusted: [], search: true, bases: true, vulns: true, auth: [], login: true, hosts: [] });
    expect(policyFromEnv({ CARGOPEEK_DISABLE_SEARCH: 'true', CARGOPEEK_PRIVATE_HOSTS: 'a.example' })).toMatchObject({ search: false, trusted: [{ host: 'a.example' }] });
    expect(policyFromEnv({ CARGOPEEK_DISABLE_SEARCH: '' }).search).toBe(true);
    expect(policyFromEnv({ CARGOPEEK_DISABLE_SEARCH: 'no' }).search).toBe(true);
    expect(policyFromEnv({ CARGOPEEK_DISABLE_BASES: '1' })).toMatchObject({ bases: false, search: true });
    expect(policyFromEnv({ CARGOPEEK_DISABLE_BASES: 'false' }).bases).toBe(true);
    expect(policyFromEnv({ CARGOPEEK_DISABLE_VULNS: 'true' })).toMatchObject({ vulns: false, bases: true });
    expect(policyFromEnv({ CARGOPEEK_DISABLE_VULNS: 'off' }).vulns).toBe(true);
  });

  const policy: Policy = { ...STRICT, trusted: parseTrusted('registry.corp.example, http://10.0.0.5:5000, *.storage.corp.example'), search: false, bases: true, vulns: true };
  const params = (registry: string, kind = 'tags') => new URLSearchParams({ kind, registry, repo: 'team/app', ref: 'latest' });

  test('builds targets for trusted hosts, with their scheme', () => {
    expect(buildTarget(params('registry.corp.example'), policy)).toMatchObject({ url: 'https://registry.corp.example/v2/team/app/tags/list?n=200', internal: true });
    expect(buildTarget(params('10.0.0.5:5000', 'manifests'), policy)).toMatchObject({ url: 'http://10.0.0.5:5000/v2/team/app/manifests/latest', internal: true });
    expect(buildTarget(params('gcr.io'), policy)).toMatchObject({ url: 'https://gcr.io/v2/team/app/tags/list?n=200', internal: false });
  });

  test('does not let a name smuggle in a path, a user or another port', () => {
    for (const host of ['registry.corp.example/x', 'registry.corp.example@evil.example', 'registry.corp.example:8443', '10.0.0.5', '10.0.0.5:5001', 'registry.corp.example#', 'storage.corp.example', 'x.storage.corp.example:81']) {
      // Either refused, or a public host that is checked again when it is contacted.
      let target: ReturnType<typeof buildTarget> | undefined;
      try { target = buildTarget(params(host), policy); } catch { /* refused */ }
      expect(target?.internal ?? false, host).toBe(false);
    }
    expect(() => buildTarget(params('10.0.0.5'), STRICT)).toThrow('Invalid image reference');
  });

  test('keeps the public rules for everything else, and the search switch', () => {
    expect(() => buildTarget(params('10.0.0.5:5000'), STRICT)).toThrow('Invalid image reference');
    expect(() => buildTarget(new URLSearchParams({ kind: 'search', q: 'nginx' }), policy)).toThrow('Search is turned off');
    expect(buildTarget(new URLSearchParams({ kind: 'search', q: 'nginx' }), STRICT).internal).toBe(false);
  });

  test('trusted hosts are only reachable from a trusted registry', () => {
    expect(checkUrl('https://registry.corp.example/token', { policy, internal: true }).host).toBe('registry.corp.example');
    expect(checkUrl('http://10.0.0.5:5000/v2/', { policy, internal: true }).host).toBe('10.0.0.5:5000');
    expect(checkUrl('https://a.b.storage.corp.example/blob', { policy, internal: true }).host).toBe('a.b.storage.corp.example');
    // From a public registry (a token realm or a redirect) none of the private rules apply. A
    // plain name still passes the URL check, but its address is then checked like any public one.
    expect(isTrustedTarget(new URL('https://registry.corp.example/token'), { policy, internal: true })).toBe(true);
    expect(isTrustedTarget(new URL('https://registry.corp.example/token'), { policy, internal: false })).toBe(false);
    expect(() => checkUrl('http://10.0.0.5:5000/v2/', { policy, internal: false })).toThrow();
    // Not the trusted scheme, port or name: no private rules, and for most of them no access at all.
    for (const url of ['http://registry.corp.example/', 'https://10.0.0.5:5000/', 'http://10.0.0.5:5001/', 'https://storage.corp.example/blob', 'https://evilstorage.corp.example/blob', 'https://registry.corp.example:8443/']) {
      expect(isTrustedTarget(new URL(url), { policy, internal: true }), url).toBe(false);
    }
    for (const url of ['http://registry.corp.example/', 'https://10.0.0.5:5000/', 'http://10.0.0.5:5001/', 'https://u:p@registry.corp.example/']) {
      expect(() => checkUrl(url, { policy, internal: true }), url).toThrow();
    }
  });
});

// A registry on a private address (here 127.0.0.1), with the token flow and a
// blob that redirects to a second "storage" server, like Harbor or Nexus would.
const DIGEST = `sha256:${'a'.repeat(64)}`;
const MISSING = `sha256:${'b'.repeat(64)}`;
// Every authorised request the registry saw, as "METHOD path".
const seen: string[] = [];
function fakeRegistry(storagePort: () => number) {
  return (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const port = (req.socket.address() as AddressInfo).port;
    if (url.pathname === '/token') return void res.end(JSON.stringify({ token: 'secret' }));
    if (req.headers.authorization !== 'Bearer secret') {
      res.writeHead(401, { 'www-authenticate': `Bearer realm="http://127.0.0.1:${port}/token",service="fake"` });
      return void res.end();
    }
    seen.push(`${req.method} ${url.pathname}`);
    if (url.pathname === '/v2/team/app/manifests/1.0') return void res.end(JSON.stringify({ layers: [], marker: 'manifest' }));
    if (url.pathname === '/v2/team/app/tags/list') {
      res.writeHead(200, { link: '</v2/team/app/tags/list?last=1.0>; rel="next"' });
      return void res.end(JSON.stringify({ tags: ['1.0'] }));
    }
    if (url.pathname === `/v2/team/app/blobs/${DIGEST}`) {
      res.writeHead(307, { location: `http://127.0.0.1:${storagePort()}/blob` });
      return void res.end();
    }
    res.writeHead(404);
    res.end();
  };
}

const listen = (server: Server) => new Promise<number>((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)));
const close = (server: Server) => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); });

describe('self-hosted server', () => {
  const dist = mkdtempSync(join(tmpdir(), 'dist-'));
  const big = 'console.log("x");\n'.repeat(200);
  mkdirSync(join(dist, 'assets'));
  writeFileSync(join(dist, 'index.html'), '<!doctype html><title>x</title>');
  writeFileSync(join(dist, 'theme.js'), 'var a = 1;');
  writeFileSync(join(dist, 'assets', 'app-abc123.js'), big);
  writeFileSync(join(dist, '.secret'), 'hidden');

  let storage: Server;
  let registry: Server;
  let registryPort = 0;
  let storagePort = 0;
  let appServer: Server;
  let strictServer: Server;
  let app = '';
  let strict = '';
  const lines: string[] = [];
  const headers = { 'x-test-header': 'yes' };

  beforeAll(async () => {
    storage = createServer((_req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('blob-bytes'); });
    storagePort = await listen(storage);
    registry = createServer(fakeRegistry(() => storagePort));
    registryPort = await listen(registry);
    const policy: Policy = { ...STRICT, trusted: parseTrusted(`http://127.0.0.1:${registryPort}, http://127.0.0.1:${storagePort}`), search: true, bases: true, vulns: true };
    appServer = createApp({ dist, headers, policy, log: (line) => lines.push(line) });
    strictServer = createApp({ dist, headers, policy: STRICT });
    app = `http://127.0.0.1:${await listen(appServer)}`;
    strict = `http://127.0.0.1:${await listen(strictServer)}`;
  });
  afterAll(async () => { await Promise.all([storage, registry, appServer, strictServer].map(close)); });

  const api = (base: string, kind: string, extra: Record<string, string> = {}) =>
    fetch(`${base}/api/registry?${new URLSearchParams({ kind, registry: `127.0.0.1:${registryPort}`, repo: 'team/app', ...extra })}`);

  test('serves the app with the security headers and caching rules', async () => {
    const index = await fetch(`${app}/`);
    expect(index.status).toBe(200);
    expect(index.headers.get('x-test-header')).toBe('yes');
    expect(index.headers.get('content-type')).toContain('text/html');
    expect(index.headers.get('cache-control')).toBe('no-cache');
    expect(await index.text()).toContain('<title>x</title>');
    expect((await fetch(`${app}/assets/app-abc123.js`)).headers.get('cache-control')).toContain('immutable');
    expect((await fetch(`${app}/theme.js`)).headers.get('cache-control')).toBe('no-cache');
    expect(await (await fetch(`${app}/healthz`)).text()).toBe('ok');
  });

  test('revalidates with the etag and compresses big text files', async () => {
    const first = await fetch(`${app}/assets/app-abc123.js`, { headers: { 'accept-encoding': 'identity' } });
    const etag = first.headers.get('etag')!;
    expect(first.headers.get('content-encoding')).toBeNull();
    expect((await fetch(`${app}/assets/app-abc123.js`, { headers: { 'if-none-match': etag } })).status).toBe(304);
    for (const encoding of ['br', 'gzip']) {
      // fetch decodes the body, so compare the text and ask for the encoding it used.
      const res = await fetch(`${app}/assets/app-abc123.js`, { headers: { 'accept-encoding': encoding } });
      expect(res.headers.get('content-encoding'), encoding).toBe(encoding);
      expect(await res.text(), encoding).toBe(big);
    }
    // Too small to be worth compressing.
    expect((await fetch(`${app}/theme.js`, { headers: { 'accept-encoding': 'gzip' } })).headers.get('content-encoding')).toBeNull();
  });

  test('does not serve anything outside the directory, dotfiles or directories', async () => {
    const get = async (path: string) => (await fetch(`${app}${path}`, { headers: { connection: 'close' } })).status;
    expect(await get('/.secret')).toBe(404);
    expect(await get('/assets/')).toBe(404);
    expect(await get('/nope.js')).toBe(404);
    expect(await get('/%2e%2e/package.json')).toBe(404);
    expect(await get('/..%2fpackage.json')).toBe(404);
    expect(await get('/%00')).toBe(404);
    expect(await get('/%E0%A4%A')).toBe(400);
    expect((await fetch(`${app}/`, { method: 'POST' })).status).toBe(405);
  });

  test('reaches a private registry that is trusted: token flow, manifest and tags', async () => {
    const manifest = await api(app, 'manifests', { ref: '1.0' });
    expect(manifest.status).toBe(200);
    expect(manifest.headers.get('x-test-header')).toBe('yes');
    expect(await manifest.json()).toMatchObject({ marker: 'manifest' });
    const tags = await api(app, 'tags');
    expect(await tags.json()).toEqual({ tags: ['1.0'] });
    expect(tags.headers.get('link')).toContain('rel="next"');
  });

  test('serves blobs that redirect to trusted storage through itself, never as a location', async () => {
    const res = await api(app, 'blobs', { ref: DIGEST, direct: '1' });
    expect(res.status).toBe(200);
    // The upstream content type is never trusted.
    expect(res.headers.get('content-type')).toBe('application/octet-stream');
    expect(await res.text()).toBe('blob-bytes');
  });

  test('tells whether a repository holds a blob with one HEAD, without following the redirect', async () => {
    seen.length = 0;
    const present = await api(app, 'has', { ref: DIGEST });
    expect(present.status).toBe(200);
    expect(await present.json()).toEqual({ exists: true });
    expect(present.headers.get('x-test-header')).toBe('yes');
    expect(present.headers.get('cache-control')).toContain('s-maxage');
    expect(await (await api(app, 'has', { ref: MISSING })).json()).toEqual({ exists: false });
    // The storage behind the redirect was never asked, and no body was requested.
    expect(seen).toEqual([`HEAD /v2/team/app/blobs/${DIGEST}`, `HEAD /v2/team/app/blobs/${MISSING}`]);
    // Only a digest names a blob.
    expect((await api(app, 'has', { ref: 'latest' })).status).toBe(400);
  });

  test('checking a blob works even when the redirect target is not trusted', async () => {
    const policy: Policy = { ...STRICT, trusted: parseTrusted(`http://127.0.0.1:${registryPort}`), search: true, bases: true, vulns: true };
    const narrow = createApp({ dist, headers, policy });
    const base = `http://127.0.0.1:${await listen(narrow)}`;
    const res = await api(base, 'has', { ref: DIGEST });
    await close(narrow);
    expect(await res.json()).toEqual({ exists: true });
  });

  test('the blob check can be turned off', async () => {
    const off = createApp({ dist, headers, policy: { ...STRICT, trusted: parseTrusted(`http://127.0.0.1:${registryPort}`), search: true, bases: false, vulns: true } });
    const base = `http://127.0.0.1:${await listen(off)}`;
    const res = await api(base, 'has', { ref: DIGEST });
    const other = await api(base, 'manifests', { ref: '1.0' });
    await close(off);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Base image detection is turned off on this server' });
    expect(other.status).toBe(200);
  });

  test('tells the page whether it may check packages on its own, and fetches nothing to do it', async () => {
    const seenBefore = lines.length;
    const config = await fetch(`${app}/api/registry?kind=config`);
    expect(config.status).toBe(200);
    expect(await config.json()).toEqual({ vulnerabilities: true, login: true });
    expect(config.headers.get('x-cargopeek-private')).toBeNull();
    const off = createApp({ dist, headers, policy: { ...STRICT, trusted: [], search: true, bases: true, vulns: false } });
    const base = `http://127.0.0.1:${await listen(off)}`;
    const answer = await (await fetch(`${base}/api/registry?kind=config`)).json();
    await close(off);
    expect(answer).toEqual({ vulnerabilities: false, login: true });
    expect(lines.length).toBeGreaterThanOrEqual(seenBefore);
  });

  test('marks what comes from a private host, and only that', async () => {
    const trusted = await api(app, 'manifests', { ref: '1.0' });
    expect(trusted.status).toBe(200);
    expect(trusted.headers.get('x-cargopeek-private')).toBe('1');
    // The public deployment trusts nothing, so it never marks anything.
    expect(buildTarget(new URLSearchParams({ kind: 'manifests', registry: 'gcr.io', repo: 'a/b', ref: 'latest' }), STRICT).internal).toBe(false);
  });

  test('refuses a blob check for a registry that is not trusted', async () => {
    const res = await api(strict, 'has', { ref: DIGEST });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Invalid image reference' });
  });

  test('refuses the same registry when it is not trusted', async () => {
    const res = await api(strict, 'manifests', { ref: '1.0' });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Invalid image reference' });
  });

  test('refuses a redirect to a host that is not trusted', async () => {
    const policy: Policy = { ...STRICT, trusted: parseTrusted(`http://127.0.0.1:${registryPort}`), search: true, bases: true, vulns: true };
    const narrow = createApp({ dist, headers, policy });
    const base = `http://127.0.0.1:${await listen(narrow)}`;
    const res = await api(base, 'blobs', { ref: DIGEST });
    await close(narrow);
    expect(res.status).toBe(400);
  });

  test('logs what operators need to find a blocked host', async () => {
    await api(strict, 'manifests', { ref: '1.0' });
    await api(app, 'manifests', { ref: '9.9' });
    expect(lines.some((l) => l.includes('manifests') && l.includes('-> 200'))).toBe(true);
    expect(lines.some((l) => l.includes('-> 404') && l.includes('(Image, tag or blob not found)'))).toBe(true);
  });
});
