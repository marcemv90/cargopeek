import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { handleRequest, parseAuth, parseHosts, parseTrusted, policyFromEnv, STRICT } from '../api/registry';
import type { Policy } from '../api/registry';

// Test credentials are built from pieces, like the fixtures of the secret rules.
const USER = ['ci', '-', 'reader'].join('');
const PASS = ['pw', ':', 'Zk93', '/', 'q'].join('');
const TOKEN = ['tok', 'en', '-', 'A1b2'].join('');
const REFRESH = ['re', 'fresh', '-', 'C3d4'].join('');
const basicOf = (user: string, pass: string) => `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
const docker = (auths: Record<string, unknown>) => JSON.stringify({ auths });

describe('registry credentials: the settings', () => {
  const noHosts = parseTrusted(undefined);

  test('reads every kind of entry, like the config.json of Docker', () => {
    const credentials = parseAuth(docker({
      'registry.corp.example': { username: USER, password: PASS },
      'ghcr.io': { auth: Buffer.from(`${USER}:${PASS}`).toString('base64') },
      'acr.corp.example': { identitytoken: REFRESH },
      'quay.io': { registrytoken: TOKEN, email: 'ignored@example.com' },
    }), noHosts);
    expect(credentials.map((c) => c.origin)).toEqual(['https://registry.corp.example', 'https://ghcr.io', 'https://acr.corp.example', 'https://quay.io']);
    expect(credentials[0]).toMatchObject({ username: USER, password: PASS });
    // The password may hold a colon: only the first one splits the pair.
    expect(credentials[1]).toMatchObject({ username: USER, password: PASS });
    expect(credentials[2]).toMatchObject({ identityToken: REFRESH });
    expect(credentials[3]).toMatchObject({ registryToken: TOKEN });
  });

  test('knows Docker Hub by its names, and its token service', () => {
    for (const key of ['docker.io', 'index.docker.io', 'registry-1.docker.io', 'https://index.docker.io/v1/', 'registry.hub.docker.com']) {
      const [one] = parseAuth(docker({ [key]: { username: USER, password: PASS } }), noHosts);
      expect(one.origin, key).toBe('https://registry-1.docker.io');
      expect(one.realms, key).toEqual(['auth.docker.io']);
    }
    expect(() => parseAuth(docker({ 'docker.io': { username: USER, password: PASS }, 'index.docker.io': { username: USER, password: PASS } }), noHosts)).toThrow(/appears twice/);
  });

  test('adds the token services the operator names', () => {
    const [one] = parseAuth(docker({ 'registry.gitlab.com': { username: USER, password: PASS, realms: ['sso.corp.example', 'A.Corp.Example:8443'] } }), noHosts);
    expect(one.realms).toEqual(['gitlab.com', 'sso.corp.example', 'a.corp.example:8443']);
    expect(() => parseAuth(docker({ 'ghcr.io': { username: USER, password: PASS, realms: ['*.corp.example'] } }), noHosts)).toThrow(/realms/);
    expect(() => parseAuth(docker({ 'ghcr.io': { username: USER, password: PASS, realms: ['https://x.example/token'] } }), noHosts)).toThrow(/realms/);
  });

  test('an http registry has to be a private host with http://, and a plain name too', () => {
    const trusted = parseTrusted('http://10.0.0.5:5000, registry:5000');
    expect(parseAuth(docker({ 'http://10.0.0.5:5000': { username: USER, password: PASS } }), trusted)[0].origin).toBe('http://10.0.0.5:5000');
    expect(parseAuth(docker({ 'registry:5000': { username: USER, password: PASS } }), trusted)[0].origin).toBe('https://registry:5000');
    for (const key of ['10.0.0.5:5000', 'http://10.0.0.5:5001', 'http://registry.corp.example', 'registry:5001', 'localhost', 'x.internal', 'registry.corp.example:80']) {
      expect(() => parseAuth(docker({ [key]: { username: USER, password: PASS } }), trusted), key).toThrow(/CARGOPEEK_PRIVATE_HOSTS/);
    }
  });

  test('rejects what is wrong, and says where without repeating a value', () => {
    const bad: [unknown, RegExp][] = [
      [{ 'ghcr.io': {} }, /no credentials/],
      [{ 'ghcr.io': { username: USER } }, /both "username" and "password"/],
      [{ 'ghcr.io': { password: PASS } }, /both "username" and "password"/],
      [{ 'ghcr.io': { username: 'a:b', password: PASS } }, /username/],
      [{ 'ghcr.io': { username: USER, password: `${PASS}\nx-evil: 1` } }, /plain string/],
      [{ 'ghcr.io': { registrytoken: `${TOKEN}\r\nx: 1` } }, /plain string/],
      [{ 'ghcr.io': { auth: 'bm9jb2xvbg==' } }, /base64 of user:password/],
      [{ 'ghcr.io': { username: 5, password: PASS } }, /plain string/],
      [{ 'ghcr.io': 'x' }, /must be an object/],
      [{ 'ghcr.io/path with space': { username: USER, password: PASS } }, /Invalid registry/],
      [{ 'ghcr.io/org/app': { username: USER, password: PASS } }, /Invalid registry/],
      [{ 'user@ghcr.io': { username: USER, password: PASS } }, /Invalid registry/],
      [{ '': { username: USER, password: PASS } }, /Invalid registry/],
    ];
    for (const [auths, message] of bad) {
      let error = '';
      try { parseAuth(docker(auths as Record<string, unknown>), noHosts); } catch (err) { error = (err as Error).message; }
      expect(error, JSON.stringify(auths)).toMatch(message);
      for (const secret of [PASS, TOKEN, 'x-evil']) expect(error).not.toContain(secret);
    }
    for (const source of ['[]', '{}', '{"auths": []}', '{"auths": 3}', 'null']) expect(() => parseAuth(source, noHosts), source).toThrow(/"auths"/);
  });

  test('a JSON error never carries a piece of the file', () => {
    const broken = `{"auths": {"ghcr.io": {"username": "${USER}", "password": "${PASS}" ,,}}}`;
    let error = '';
    try { parseAuth(broken, noHosts); } catch (err) { error = (err as Error).message; }
    expect(error).toBe('CARGOPEEK_REGISTRY_AUTH is not valid JSON');
    expect(error).not.toContain(PASS);
    expect(parseAuth('', noHosts)).toEqual([]);
    expect(parseAuth(undefined, noHosts)).toEqual([]);
    expect(parseAuth('  \n', noHosts)).toEqual([]);
  });

  test('comes from the environment or from a file, not both', () => {
    const dir = mkdtempSync(join(tmpdir(), 'auth-'));
    const file = join(dir, 'config.json');
    writeFileSync(file, docker({ 'registry.corp.example': { username: USER, password: PASS } }));
    expect(policyFromEnv({}).auth).toEqual([]);
    expect(policyFromEnv({ CARGOPEEK_REGISTRY_AUTH: docker({ 'ghcr.io': { registrytoken: TOKEN } }) }).auth).toHaveLength(1);
    expect(policyFromEnv({ CARGOPEEK_REGISTRY_AUTH_FILE: file }).auth[0]).toMatchObject({ origin: 'https://registry.corp.example', username: USER });
    expect(() => policyFromEnv({ CARGOPEEK_REGISTRY_AUTH: '{}', CARGOPEEK_REGISTRY_AUTH_FILE: file })).toThrow(/only one/);
    expect(() => policyFromEnv({ CARGOPEEK_REGISTRY_AUTH_FILE: join(dir, 'missing.json') })).toThrow('Cannot read CARGOPEEK_REGISTRY_AUTH_FILE (ENOENT)');
    writeFileSync(file, '{"auths": {"ghcr.io": {"username": "a", "password": ');
    expect(() => policyFromEnv({ CARGOPEEK_REGISTRY_AUTH_FILE: file })).toThrow('CARGOPEEK_REGISTRY_AUTH_FILE is not valid JSON');
  });

  test('reads the names the page may be served under', () => {
    expect(parseHosts(undefined)).toEqual([]);
    expect(parseHosts('Cargopeek.Corp.Example, localhost:8080 [::1]:8080')).toEqual(['cargopeek.corp.example', 'localhost:8080', '[::1]:8080']);
    for (const bad of ['*', 'a/b', 'x@y', 'a b:c', 'http://x.example']) expect(() => parseHosts(bad), bad).toThrow(/CARGOPEEK_ALLOWED_HOSTS/);
    expect(policyFromEnv({ CARGOPEEK_ALLOWED_HOSTS: 'a.example' }).hosts).toEqual(['a.example']);
  });
});

// A registry and its token service, on loopback, with a log of what each one was sent.
interface Seen { method: string; path: string; authorization?: string; body?: string }
const servers: Server[] = [];
const listen = (handler: (req: IncomingMessage, res: ServerResponse, body: string) => void, log: Seen[]) => new Promise<number>((resolve) => {
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      log.push({ method: req.method ?? '', path: req.url ?? '', authorization: req.headers.authorization, body: body || undefined });
      handler(req, res, body);
    });
  });
  servers.push(server);
  server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
});
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((done) => { s.closeAllConnections(); s.close(() => done()); })));
});

const DIGEST = `sha256:${'a'.repeat(64)}`;
const MANIFEST = JSON.stringify({ marker: 'manifest' });
const origin = (port: number) => `http://127.0.0.1:${port}`;
const policyFor = (ports: number[], auths: Record<string, unknown>): Policy => {
  const trusted = parseTrusted(ports.map((p) => origin(p)).join(','));
  return { ...STRICT, trusted, auth: parseAuth(docker(auths), trusted) };
};
const call = (policy: Policy, port: number, kind: string, extra: Record<string, string> = {}, headers: Record<string, string> = {}) =>
  handleRequest(new Request(`http://localhost/api/registry?${new URLSearchParams({ kind, registry: `127.0.0.1:${port}`, repo: 'team/app', ref: '1.0', ...extra })}`, { headers }), policy);

describe('registry credentials: signing in', () => {
  test('answers a Basic challenge with the account of that registry', async () => {
    const log: Seen[] = [];
    const port = await listen((req, res) => {
      if (req.headers.authorization !== basicOf(USER, PASS)) { res.writeHead(401, { 'www-authenticate': 'Basic realm="registry"' }); return void res.end(); }
      res.end(MANIFEST);
    }, log);
    const res = await call(policyFor([port], { [origin(port)]: { username: USER, password: PASS } }), port, 'manifests');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ marker: 'manifest' });
    expect(log.map((l) => l.authorization)).toEqual([undefined, basicOf(USER, PASS)]);
  });

  test('gets a token with the password, and uses only the token on the registry', async () => {
    const log: Seen[] = [];
    const port = await listen((req, res) => {
      const url = new URL(req.url ?? '/', 'http://x');
      if (url.pathname === '/token') {
        if (req.headers.authorization !== basicOf(USER, PASS)) { res.writeHead(401); return void res.end('{}'); }
        expect(url.searchParams.get('service')).toBe('fake');
        expect(url.searchParams.get('scope')).toBe('repository:team/app:pull');
        expect(url.searchParams.get('account')).toBe(USER);
        return void res.end(JSON.stringify({ token: TOKEN }));
      }
      if (req.headers.authorization !== `Bearer ${TOKEN}`) {
        res.writeHead(401, { 'www-authenticate': `Bearer realm="${origin(port)}/token",service="fake",scope="repository:team/app:pull"` });
        return void res.end();
      }
      res.end(MANIFEST);
    }, log);
    const res = await call(policyFor([port], { [origin(port)]: { auth: Buffer.from(`${USER}:${PASS}`).toString('base64') } }), port, 'manifests');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ marker: 'manifest' });
    // The registry itself never saw the password.
    expect(log.filter((l) => !l.path.startsWith('/token')).map((l) => l.authorization)).toEqual([undefined, `Bearer ${TOKEN}`]);
    expect(log.find((l) => l.path.startsWith('/token'))?.authorization).toBe(basicOf(USER, PASS));
  });

  test('exchanges a refresh token for an access token', async () => {
    const log: Seen[] = [];
    const port = await listen((req, res, body) => {
      if (req.url === '/token') {
        const form = new URLSearchParams(body);
        if (req.method !== 'POST' || form.get('grant_type') !== 'refresh_token' || form.get('refresh_token') !== REFRESH) { res.writeHead(401); return void res.end('{}'); }
        expect(form.get('service')).toBe('fake');
        expect(form.get('scope')).toBe('repository:team/app:pull');
        return void res.end(JSON.stringify({ access_token: TOKEN }));
      }
      if (req.headers.authorization !== `Bearer ${TOKEN}`) {
        res.writeHead(401, { 'www-authenticate': `Bearer realm="${origin(port)}/token",service="fake",scope="repository:team/app:pull"` });
        return void res.end();
      }
      res.end(MANIFEST);
    }, log);
    const res = await call(policyFor([port], { [origin(port)]: { identitytoken: REFRESH } }), port, 'manifests');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ marker: 'manifest' });
  });

  test('sends a registry token as it is, without asking the token service', async () => {
    const log: Seen[] = [];
    const port = await listen((req, res) => {
      if (req.headers.authorization !== `Bearer ${TOKEN}`) { res.writeHead(401, { 'www-authenticate': `Bearer realm="${origin(port)}/token",service="fake"` }); return void res.end(); }
      res.end(MANIFEST);
    }, log);
    const res = await call(policyFor([port], { [origin(port)]: { registrytoken: TOKEN } }), port, 'manifests');
    expect(res.status).toBe(200);
    expect(log.some((l) => l.path.startsWith('/token'))).toBe(false);
  });

  test('a registry that needs nothing is not sent anything', async () => {
    const log: Seen[] = [];
    const port = await listen((_req, res) => res.end(MANIFEST), log);
    const res = await call(policyFor([port], { [origin(port)]: { username: USER, password: PASS } }), port, 'manifests');
    expect(res.status).toBe(200);
    expect(log).toHaveLength(1);
    expect(log[0].authorization).toBeUndefined();
    // Nothing was signed in, so the answer is not marked and may be cached by anyone.
    expect(res.headers.get('cache-control')).toContain('s-maxage');
  });

  test('never sends the password to a token service the operator did not name', async () => {
    const stolen: Seen[] = [];
    const evil = await listen((_req, res) => res.end(JSON.stringify({ token: 'x' })), stolen);
    const log: Seen[] = [];
    const port = await listen((_req, res) => {
      res.writeHead(401, { 'www-authenticate': `Bearer realm="${origin(evil)}/token",service="fake"` });
      res.end();
    }, log);
    const policy = policyFor([port, evil], { [origin(port)]: { username: USER, password: PASS } });
    const res = await call(policy, port, 'manifests');
    expect(res.status).toBe(403);
    const body = JSON.stringify(await res.json());
    expect(body).toContain('token service');
    expect(body).not.toContain(PASS);
    // The other service heard nothing at all: no token request, no header.
    expect(stolen).toEqual([]);
  });

  test('sends it to a token service the operator did name', async () => {
    const service: Seen[] = [];
    const tokenPort = await listen((req, res) => {
      if (req.headers.authorization !== basicOf(USER, PASS)) { res.writeHead(401); return void res.end('{}'); }
      res.end(JSON.stringify({ token: TOKEN }));
    }, service);
    const log: Seen[] = [];
    const port = await listen((req, res) => {
      if (req.headers.authorization !== `Bearer ${TOKEN}`) { res.writeHead(401, { 'www-authenticate': `Bearer realm="${origin(tokenPort)}/token",service="fake"` }); return void res.end(); }
      res.end(MANIFEST);
    }, log);
    const policy = policyFor([port, tokenPort], { [origin(port)]: { username: USER, password: PASS, realms: [`127.0.0.1:${tokenPort}`] } });
    expect((await call(policy, port, 'manifests')).status).toBe(200);
    expect(service.map((s) => s.authorization)).toEqual([basicOf(USER, PASS)]);
  });

  test('does not keep the account across a redirect to the storage, and serves the blob itself', async () => {
    const storageLog: Seen[] = [];
    const storage = await listen((_req, res) => res.end('blob-bytes'), storageLog);
    const log: Seen[] = [];
    const port = await listen((req, res) => {
      if (req.headers.authorization !== basicOf(USER, PASS)) { res.writeHead(401, { 'www-authenticate': 'Basic realm="r"' }); return void res.end(); }
      res.writeHead(307, { location: `${origin(storage)}/signed?sig=1` });
      res.end();
    }, log);
    const policy = policyFor([port, storage], { [origin(port)]: { username: USER, password: PASS } });
    // The page asks for the address of the storage (direct=1), as it does for a public registry.
    const res = await call(policy, port, 'blobs', { ref: DIGEST, direct: '1' });
    expect(res.status).toBe(200);
    // It gets the bytes, not a location: a signed address of private storage stays here.
    expect(await res.text()).toBe('blob-bytes');
    expect(storageLog).toHaveLength(1);
    expect(storageLog[0].authorization).toBeUndefined();
  });

  test('keeps what it read from going to a shared cache, and marks it private', async () => {
    const log: Seen[] = [];
    const port = await listen((req, res) => {
      if (req.headers.authorization !== basicOf(USER, PASS)) { res.writeHead(401, { 'www-authenticate': 'Basic realm="r"' }); return void res.end(); }
      res.end(req.method === 'HEAD' ? undefined : MANIFEST);
    }, log);
    const policy = policyFor([port], { [origin(port)]: { username: USER, password: PASS } });
    const manifest = await call(policy, port, 'manifests');
    expect(manifest.headers.get('x-cargopeek-private')).toBe('1');
    expect(manifest.headers.get('cache-control')).toMatch(/^private/);
    expect(manifest.headers.get('cache-control')).not.toContain('s-maxage');
    const immutable = await call(policy, port, 'manifests', { ref: DIGEST });
    expect(immutable.headers.get('cache-control')).toMatch(/^private/);
    const has = await call(policy, port, 'has', { ref: DIGEST });
    expect(await has.json()).toEqual({ exists: true });
    expect(has.headers.get('cache-control')).toMatch(/^private/);
  });

  test('reports a refused password without repeating it, and one that fits nothing', async () => {
    const port = await listen((req, res) => {
      if (req.url?.startsWith('/token')) { res.writeHead(401); return void res.end(JSON.stringify({ details: PASS })); }
      res.writeHead(401, { 'www-authenticate': `Bearer realm="${origin(port)}/token",service="fake"` });
      res.end();
    }, []);
    const policy = policyFor([port], { [origin(port)]: { username: USER, password: PASS } });
    const res = await call(policy, port, 'manifests');
    expect(res.status).toBe(403);
    const text = JSON.stringify(await res.json());
    expect(text).toContain('rejected the credentials');
    expect(text).not.toContain(PASS);

    // A token that the registry then refuses: the account has no access to this image.
    const port2 = await listen((req, res) => {
      if (req.url?.startsWith('/token')) return void res.end(JSON.stringify({ token: TOKEN }));
      res.writeHead(401, { 'www-authenticate': `Bearer realm="${origin(port2)}/token",service="fake"` });
      res.end();
    }, []);
    const denied = await call(policyFor([port2], { [origin(port2)]: { username: USER, password: PASS } }), port2, 'manifests');
    expect(denied.status).toBe(401);
    expect(await denied.json()).toEqual({ error: 'The credentials configured on this server do not give access to this image' });

    // Basic wanted, only a refresh token held: nothing fits.
    const port3 = await listen((_req, res) => { res.writeHead(401, { 'www-authenticate': 'Basic realm="r"' }); res.end(); }, []);
    const nothing = await call(policyFor([port3], { [origin(port3)]: { identitytoken: REFRESH } }), port3, 'manifests');
    expect(nothing.status).toBe(403);
    expect(JSON.stringify(await nothing.json())).toContain('do not fit');
  });

  test('uses an account for its own registry only', async () => {
    const otherLog: Seen[] = [];
    const other = await listen((req, res) => {
      if (!req.headers.authorization) { res.writeHead(401, { 'www-authenticate': 'Basic realm="r"' }); return void res.end(); }
      res.end(MANIFEST);
    }, otherLog);
    const mine = await listen((_req, res) => res.end(MANIFEST), []);
    const policy = policyFor([mine, other], { [origin(mine)]: { username: USER, password: PASS } });
    const res = await call(policy, other, 'manifests');
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'This image does not allow anonymous access' });
    expect(otherLog.every((l) => l.authorization === undefined)).toBe(true);
    // Same host, another port, is another registry.
    expect(policy.auth.map((c) => c.origin)).toEqual([origin(mine)]);
  });
});

describe('the names the page may be served under', () => {
  test('refuses a request that arrives under another name, and lets the listed ones in', async () => {
    const port = await listen((_req, res) => res.end(MANIFEST), []);
    const policy: Policy = { ...policyFor([port], { [origin(port)]: { username: USER, password: PASS } }), hosts: parseHosts('cargopeek.corp.example, localhost:8080') };
    const refused = await call(policy, port, 'manifests', {}, { host: 'attacker.example' });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: 'Host not allowed' });
    expect((await call(policy, port, 'manifests', {}, { host: 'attacker.example:8080' })).status).toBe(403);
    expect((await call(policy, port, 'manifests', {}, { host: 'cargopeek.corp.example' })).status).toBe(200);
    // No port in the entry: any port.
    expect((await call(policy, port, 'manifests', {}, { host: 'Cargopeek.Corp.Example:8443' })).status).toBe(200);
    expect((await call(policy, port, 'manifests', {}, { host: 'localhost:8080' })).status).toBe(200);
    // A port in the entry has to match.
    expect((await call(policy, port, 'manifests', {}, { host: 'localhost:9090' })).status).toBe(403);
    // The configuration answer is behind the same check.
    expect((await handleRequest(new Request('http://localhost/api/registry?kind=config', { headers: { host: 'attacker.example' } }), policy)).status).toBe(403);
  });

  test('is off when no name is listed', async () => {
    const port = await listen((_req, res) => res.end(MANIFEST), []);
    expect((await call(policyFor([port], { [origin(port)]: { username: USER, password: PASS } }), port, 'manifests', {}, { host: 'anything.example' })).status).toBe(200);
  });
});
