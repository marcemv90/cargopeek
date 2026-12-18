/// <reference types="node" />
// Stateless gateway to OCI registries. Needed because most registries do not
// send CORS headers. It signs in to a registry with one of two accounts, and only
// ever sends it to the registry it is for: the operator's, set in the environment
// (CARGOPEEK_REGISTRY_AUTH), or the one a person typed in the page, which arrives in
// a header of each request, is used for that request and is never stored or logged.
//
// By default only public HTTPS hosts are reachable. The operator of a self-hosted
// instance can name private registries with CARGOPEEK_PRIVATE_HOSTS (see
// docs/self-hosting/private-registries.md). Without anything set, a registry is
// read anonymously unless the person signs in from the page.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import type { IncomingMessage } from 'node:http';
import { pipeline, Readable } from 'node:stream';
import type { Transform } from 'node:stream';

const REPO = /^[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*(?:\/[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*)*$/;
const TAG = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
const DIGEST = /^sha256:[a-f0-9]{64}$/;
// The most a manifest may weigh when it is kept: the limit the OCI specification gives registries.
const MAX_MANIFEST = 4 * 1024 * 1024;
const HOST = /^(?=.{1,253}(?::|$))(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*(?::\d{1,5})?$/i;

const ACCEPT = [
  'application/vnd.oci.image.index.v1+json',
  'application/vnd.oci.image.manifest.v1+json',
  'application/vnd.docker.distribution.manifest.list.v2+json',
  'application/vnd.docker.distribution.manifest.v2+json',
].join(', ');

// A host the operator of a self-hosted instance trusts, for registries on a
// private network. It may resolve to a private address and, if written with
// http://, be reached without TLS.
export interface TrustedHost {
  // Lowercase name, IPv4 address or [IPv6] literal, as URL.hostname writes it.
  host: string;
  // "*.example.com": any subdomain, not example.com itself.
  wildcard: boolean;
  port: number;
  http: boolean;
}

// Somewhere to keep what was read by digest, so it is not downloaded again. Optional:
// the Vercel deployment has none, and a self-hosted server has one only when the
// operator sets CARGOPEEK_CACHE_DIR (server/cache.ts holds the implementation, so this
// file stays free of the file system). A digest names its content, so what is stored
// under one never goes stale.
export interface BlobCache {
  // What is stored for `digest` in `space`, or null.
  open(space: string, digest: string): Promise<{ stream: Readable; size: number } | null>;
  // Keeps what passes through while it is sent on. The stream to read the upstream body
  // through, or null when there is nothing to do (already kept, being kept, too big).
  // `size` is the Content-Length when the registry gave one. Only what hashes to `digest`
  // is kept.
  store(space: string, digest: string, size: number | null): Transform | null;
}

export interface Policy {
  trusted: TrustedHost[];
  // Suggestions from Docker Hub while typing. Off for networks without internet.
  search: boolean;
  // Looks up which public repositories hold the layers of an image, to name
  // its base images. Sends layer digests to those registries.
  bases: boolean;
  // Lets the page check the packages of an image against OSV.dev on its own. The
  // page calls OSV straight from the browser, so this only tells it whether it may:
  // it sends the names and versions of the packages it found.
  vulns: boolean;
  // The accounts the gateway signs in with, one per registry.
  auth: Credential[];
  // Lets a person sign in to a registry from the page. The username and password
  // (or token) then pass through this server, in a header of each request, so an
  // operator who does not want that turns it off.
  login: boolean;
  // Names the page may be served under (the Host header). Empty: any. Set it where
  // the gateway holds credentials, so a page on another name cannot use it.
  hosts: string[];
  // Keeps manifests and blobs read by digest. Never set from the environment here: the
  // self-hosted server adds it (CARGOPEEK_CACHE_DIR), so nothing is written anywhere else.
  cache?: BlobCache;
}

// What the gateway signs in with at one registry. It is only ever sent to that
// registry (and to its token service, see `realms`), never to the browser and never
// to a host a redirect points at.
export interface Credential {
  // "https://registry.corp.example", "http://10.0.0.5:5000": the scheme, host and port of the registry.
  origin: string;
  username?: string;
  password?: string;
  // An OAuth2 refresh token, exchanged at the token service (Azure Container Registry).
  identityToken?: string;
  // A token the registry takes as it is.
  registryToken?: string;
  // Hosts of token services, besides the registry itself, that may receive these credentials.
  realms: string[];
  // Typed in the page and sent with the request, not set by the operator. Never kept.
  fromRequest?: boolean;
}

// What the public deployment uses: nothing is trusted and nothing is signed in.
export const STRICT: Policy = { trusted: [], search: true, bases: true, vulns: true, auth: [], login: true, hosts: [] };

const ENTRY = /^(?:(https?):\/\/)?(\*\.)?(\[[0-9a-f:.]+\]|[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?::(\d{1,5}))?$/i;

// "registry.corp.example, http://10.0.0.5:5000, *.storage.corp.example:9000".
// Throws on a bad entry, so a typo stops the server at start instead of
// silently leaving a registry unreachable (or, worse, a pattern too wide).
export function parseTrusted(value: string | undefined): TrustedHost[] {
  return (value ?? '').split(/[\s,]+/).filter(Boolean).map((entry) => {
    const match = ENTRY.exec(entry);
    if (!match) throw new Error(`Invalid host in CARGOPEEK_PRIVATE_HOSTS: "${entry}"`);
    const isHttp = match[1]?.toLowerCase() === 'http';
    const port = match[4] ? Number(match[4]) : isHttp ? 80 : 443;
    let host: string;
    try { host = new URL(`${isHttp ? 'http' : 'https'}://${match[3]}`).hostname; } catch { throw new Error(`Invalid host in CARGOPEEK_PRIVATE_HOSTS: "${entry}"`); }
    if (port < 1 || port > 65535) throw new Error(`Invalid port in CARGOPEEK_PRIVATE_HOSTS: "${entry}"`);
    if (match[2] && (!host.includes('.') || net.isIP(host.replace(/^\[|\]$/g, '')))) throw new Error(`A wildcard needs a domain name in CARGOPEEK_PRIVATE_HOSTS: "${entry}"`);
    return { host, wildcard: Boolean(match[2]), port, http: isHttp };
  });
}

// Docker Hub is known by several names, and its token service is another host.
const HUB_NAMES = new Set(['docker.io', 'index.docker.io', 'registry-1.docker.io', 'registry.hub.docker.com']);
const KNOWN_REALMS: Record<string, string[]> = {
  'https://registry-1.docker.io': ['auth.docker.io'],
  'https://registry.gitlab.com': ['gitlab.com'],
};
const CONTROL = /[\u0000-\u001f\u007f]/;

// "registry.corp.example", "http://10.0.0.5:5000", or the key `docker login` writes for
// Docker Hub ("https://index.docker.io/v1/"): the origin the entry is for.
function originOfKey(key: string): string | null {
  // A path would narrow the account to part of a registry, which it cannot be: only the
  // "/v1/" of the key `docker login` writes for Docker Hub is accepted.
  const match = /^(?:(https?):\/\/)?([^/\s]+)(?:\/(?:v[12]\/)?)?$/i.exec(key.trim());
  if (!match || !/^[a-z0-9.:[\]-]{1,260}$/i.test(match[2])) return null;
  const scheme = (match[1] ?? 'https').toLowerCase();
  const host = HUB_NAMES.has(match[2].toLowerCase()) && scheme === 'https' ? 'registry-1.docker.io' : match[2];
  try { return new URL(`${scheme}://${host}`).origin; } catch { return null; }
}

// The header the page sends the account it signed in with, for the registry of that
// request alone: `Basic <base64 of user:password>` or `Bearer <token>`. It is not
// `Authorization`, which a proxy in front of the page may use for its own sign-in.
export const LOGIN_HEADER = 'x-registry-authorization';

// Reads it into the account of one registry. Strict, and the message never carries the
// value: what is wrong with it is said by the shape, not by quoting it.
export function parseLogin(value: string, origin: string): Credential {
  const bad = () => new HttpError(400, 'The sign-in sent with the request is not valid');
  if (value.length > 4200) throw bad();
  const match = /^(Basic|Bearer) (\S+)$/i.exec(value.trim());
  if (!match) throw bad();
  const credential: Credential = { origin, realms: [...(KNOWN_REALMS[origin] ?? [])], fromRequest: true };
  if (match[1].toLowerCase() === 'bearer') {
    if (!/^[A-Za-z0-9\-._~+/]+=*$/.test(match[2])) throw bad();
    credential.registryToken = match[2];
    return credential;
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(match[2])) throw bad();
  const decoded = Buffer.from(match[2], 'base64').toString('utf8');
  const colon = decoded.indexOf(':');
  const username = decoded.slice(0, colon);
  const password = decoded.slice(colon + 1);
  if (colon < 1 || !password || username.length > 256 || password.length > 2048 || CONTROL.test(username) || CONTROL.test(password)) throw bad();
  credential.username = username;
  credential.password = password;
  return credential;
}

// The accounts of the gateway, written like the `auths` of a Docker config.json (what
// `docker login` saves, or a Kubernetes dockerconfigjson secret):
//   { "auths": { "registry.corp.example": { "username": "ci", "password": "..." } } }
// An entry has `auth` (base64 of user:password), or `username` and `password`, or
// `identitytoken`, or `registrytoken`. Throws on anything wrong, and never puts a value
// in the message: the text of a JSON error would carry a piece of the secret.
export function parseAuth(source: string | undefined, trusted: TrustedHost[], name = 'CARGOPEEK_REGISTRY_AUTH'): Credential[] {
  if (!source?.trim()) return [];
  let doc: unknown;
  try { doc = JSON.parse(source); } catch { throw new Error(`${name} is not valid JSON`); }
  const auths = (doc as { auths?: unknown } | null)?.auths;
  if (!auths || typeof auths !== 'object' || Array.isArray(auths)) throw new Error(`${name} must be an object with an "auths" object, like the config.json of Docker`);
  const found = new Map<string, Credential>();
  for (const [key, raw] of Object.entries(auths)) {
    const origin = originOfKey(key);
    if (!origin) throw new Error(`Invalid registry in ${name}: "${key}"`);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`The entry for "${key}" in ${name} must be an object`);
    const entry = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k.toLowerCase(), v])) as Record<string, unknown>;
    const text = (field: string): string | undefined => {
      const value = entry[field];
      if (value === undefined || value === null || value === '') return undefined;
      if (typeof value !== 'string' || CONTROL.test(value)) throw new Error(`"${field}" of "${key}" in ${name} must be a plain string`);
      return value;
    };
    const credential: Credential = { origin, realms: [] };
    const auth = text('auth');
    if (auth) {
      const decoded = Buffer.from(auth, 'base64').toString('utf8');
      const colon = decoded.indexOf(':');
      if (colon < 1) throw new Error(`"auth" of "${key}" in ${name} must be the base64 of user:password`);
      credential.username = decoded.slice(0, colon);
      credential.password = decoded.slice(colon + 1);
    }
    const username = text('username');
    const password = text('password');
    if (username !== undefined || password !== undefined) {
      if (!username || password === undefined) throw new Error(`"${key}" in ${name} needs both "username" and "password"`);
      credential.username = username;
      credential.password = password;
    }
    if (credential.username !== undefined && (credential.username.includes(':') || CONTROL.test(credential.username))) throw new Error(`The username of "${key}" in ${name} cannot contain a colon or a control character`);
    credential.identityToken = text('identitytoken');
    credential.registryToken = text('registrytoken');
    if (credential.username === undefined && !credential.identityToken && !credential.registryToken) {
      throw new Error(`The entry for "${key}" in ${name} has no credentials: give "auth", "username" and "password", "identitytoken" or "registrytoken"`);
    }
    const realms = entry.realms === undefined ? [] : Array.isArray(entry.realms) ? entry.realms : [entry.realms];
    credential.realms = [...(KNOWN_REALMS[origin] ?? [])];
    for (const realm of realms) {
      if (typeof realm !== 'string' || !/^[a-z0-9.-]+(?::\d{1,5})?$/i.test(realm) || !realm.includes('.')) throw new Error(`"realms" of "${key}" in ${name} must be host names such as "auth.corp.example"`);
      credential.realms.push(realm.toLowerCase());
    }
    // Credentials are not kept for a place the gateway would refuse to talk to.
    const url = new URL(origin);
    const port = Number(url.port || 443);
    const publicName = url.protocol === 'https:' && HOST.test(url.host) && !/\.(local|internal|localhost)(:|$)/i.test(url.host) && (port === 443 || port >= 1024);
    if (!publicName && !trustedFor(url, { ...STRICT, trusted })) {
      throw new Error(`"${key}" in ${name} is not a registry this server may reach: list it in CARGOPEEK_PRIVATE_HOSTS${url.protocol === 'http:' ? ' with http://' : ''}`);
    }
    if (found.has(origin)) throw new Error(`"${key}" appears twice in ${name}`);
    found.set(origin, credential);
  }
  return [...found.values()];
}

// "cargopeek.corp.example, localhost:8080": the Host header of the page. No port: any port.
export function parseHosts(value: string | undefined): string[] {
  return (value ?? '').split(/[\s,]+/).filter(Boolean).map((entry) => {
    if (!/^(?:[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?|\[[0-9a-f:.]+\])(?::\d{1,5})?$/i.test(entry)) throw new Error(`Invalid host in CARGOPEEK_ALLOWED_HOSTS: "${entry}"`);
    return entry.toLowerCase();
  });
}

export function policyFromEnv(env: Record<string, string | undefined> = process.env): Policy {
  const trusted = parseTrusted(env.CARGOPEEK_PRIVATE_HOSTS);
  const inline = env.CARGOPEEK_REGISTRY_AUTH?.trim();
  const file = env.CARGOPEEK_REGISTRY_AUTH_FILE?.trim();
  if (inline && file) throw new Error('Set only one of CARGOPEEK_REGISTRY_AUTH and CARGOPEEK_REGISTRY_AUTH_FILE');
  let source = inline;
  if (file) {
    try { source = readFileSync(file, 'utf8'); } catch (err) { throw new Error(`Cannot read CARGOPEEK_REGISTRY_AUTH_FILE (${(err as NodeJS.ErrnoException).code ?? 'error'})`); }
  }
  return {
    trusted,
    search: !/^(1|true|yes|on)$/i.test((env.CARGOPEEK_DISABLE_SEARCH ?? '').trim()),
    bases: !/^(1|true|yes|on)$/i.test((env.CARGOPEEK_DISABLE_BASES ?? '').trim()),
    vulns: !/^(1|true|yes|on)$/i.test((env.CARGOPEEK_DISABLE_VULNS ?? '').trim()),
    auth: parseAuth(source, trusted, file ? 'CARGOPEEK_REGISTRY_AUTH_FILE' : 'CARGOPEEK_REGISTRY_AUTH'),
    login: !/^(1|true|yes|on)$/i.test((env.CARGOPEEK_DISABLE_LOGIN ?? '').trim()),
    hosts: parseHosts(env.CARGOPEEK_ALLOWED_HOSTS),
  };
}

let current: Policy | undefined;
// Read from the environment on first use, so a bad value is reported by the
// server at start (it calls this) and costs nothing where nothing is set.
export const getPolicy = (): Policy => (current ??= policyFromEnv());

function trustedFor(url: URL, policy: Policy): TrustedHost | undefined {
  const plain = url.protocol === 'http:';
  if (!plain && url.protocol !== 'https:') return undefined;
  const port = Number(url.port || (plain ? 80 : 443));
  return policy.trusted.find((t) => t.http === plain && t.port === port
    && (t.wildcard ? url.hostname.endsWith(`.${t.host}`) : url.hostname === t.host));
}

// What one request may reach. Trusted hosts are only reachable when the
// registry the user asked for is itself trusted: otherwise any public
// registry could point a token realm or a redirect at an internal service.
interface Scope {
  policy: Policy;
  internal: boolean;
  // The account of the registry the user asked for, when the operator gave one.
  credential?: Credential;
  // Set once a request carried it: what came back is private, and is treated so.
  credentialed?: boolean;
}

// Whether the private-network rules apply to this URL: it must be a trusted
// host, and the registry the user asked for must be trusted too.
export const isTrustedTarget = (url: URL, scope: Scope): boolean => scope.internal && trustedFor(url, scope.policy) !== undefined;

const blocked = new net.BlockList();
for (const [ip, bits] of <[string, number][]>[['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['224.0.0.0', 3]]) blocked.addSubnet(ip, bits, 'ipv4');

// Only global unicast IPv6 (2000::/3) is allowed.
const global6 = new net.BlockList();
global6.addSubnet('2000::', 3, 'ipv6');

export function isPublicAddress(address: string, family: number): boolean {
  return family === 6 ? global6.check(address, 'ipv6') : !blocked.check(address, 'ipv4');
}

// Validating inside the socket lookup also covers DNS rebinding.
const safeLookup: net.LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (err, list) => {
    if (err) return callback(err, '');
    if (!list.length || list.some((a) => !isPublicAddress(a.address, a.family))) {
      return callback(new HttpError(400, 'Registry resolves to a non-public address') as NodeJS.ErrnoException, '');
    }
    if (options.all) return callback(null, list);
    callback(null, list[0].address, list[0].family);
  });
};

class HttpError extends Error {
  status: number;
  // For the page to act on without reading the words: "login" is a sign-in the registry
  // did not accept (the page forgets it and asks again).
  code?: string;
  constructor(status: number, message: string, code?: string) { super(message); this.status = status; this.code = code; }
}

export function checkUrl(value: string, scope: Scope = { policy: STRICT, internal: false }): URL {
  const url = new URL(value);
  if (url.username || url.password) throw new HttpError(400, 'Only plain HTTPS URLs are allowed');
  if (scope.internal && trustedFor(url, scope.policy)) return url;
  const port = Number(url.port || 443);
  if (url.protocol !== 'https:') throw new HttpError(400, 'Only plain HTTPS URLs are allowed');
  if (!HOST.test(url.host) || /\.(local|internal|localhost)(:|$)/i.test(url.host)) throw new HttpError(400, 'Host not allowed');
  if (port !== 443 && port < 1024) throw new HttpError(400, 'Port not allowed');
  return url;
}

function send(url: string, headers: Record<string, string>, scope: Scope, method: 'GET' | 'HEAD' | 'POST' = 'GET', body?: string): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const target = checkUrl(url, scope);
    // Trusted hosts may be private, so their addresses are not checked.
    const lookup = isTrustedTarget(target, scope) ? undefined : safeLookup;
    const sent = body === undefined ? headers : { ...headers, 'content-type': 'application/x-www-form-urlencoded', 'content-length': String(Buffer.byteLength(body)) };
    const req = (target.protocol === 'http:' ? http : https).request(target, { method, headers: sent, lookup, timeout: 20000 }, resolve);
    req.on('timeout', () => req.destroy(new HttpError(504, 'Registry timed out')));
    req.on('error', reject);
    req.end(body);
  });
}

async function readText(res: IncomingMessage, limit = 1 << 20): Promise<string> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of res) {
    size += chunk.length;
    if (size > limit) throw new HttpError(502, 'Upstream response too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function anonymousToken(challenge: string | undefined, scope: Scope): Promise<string | null> {
  if (!/^Bearer /i.test(challenge || '')) return null;
  const params: Record<string, string> = Object.fromEntries([...challenge!.matchAll(/(\w+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
  if (!params.realm) return null;
  const url = checkUrl(params.realm, scope);
  if (params.service) url.searchParams.set('service', params.service);
  if (params.scope) url.searchParams.set('scope', params.scope);
  const res = await send(url.href, { 'user-agent': 'cargopeek' }, scope);
  const text = await readText(res);
  if (res.statusCode !== 200) return null;
  const body = JSON.parse(text) as { token?: string; access_token?: string };
  return body.token || body.access_token || null;
}

const basic = (credential: Credential): string => `Basic ${Buffer.from(`${credential.username}:${credential.password}`).toString('base64')}`;

// Answers the challenge of a registry with the account the operator gave for it.
// Returns the Authorization header, or null when the account has nothing for that
// kind of challenge. The account only goes to the registry and to token services the
// operator named (`realms`, over HTTPS unless the registry itself is plain HTTP): a
// registry, or something between us and it, cannot send the password anywhere else by
// naming another realm.
async function authorize(challenge: string | undefined, credential: Credential, scope: Scope): Promise<string | null> {
  const kind = /^(\w+)/.exec(challenge?.trim() ?? '')?.[1].toLowerCase();
  if (kind === 'basic') return credential.username === undefined ? null : basic(credential);
  if (kind !== 'bearer') return null;
  if (credential.registryToken) return `Bearer ${credential.registryToken}`;
  const params: Record<string, string> = Object.fromEntries([...challenge!.matchAll(/(\w+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
  if (!params.realm) return null;
  const realm = checkUrl(params.realm, scope);
  const registry = new URL(credential.origin);
  if (realm.origin !== registry.origin && !((realm.protocol === 'https:' || registry.protocol === 'http:') && credential.realms.includes(realm.host.toLowerCase()))) {
    console.error(`gateway: the token service ${realm.host} of ${registry.host} is not in "realms" of its credentials, so none were sent`);
    throw new HttpError(403, credential.fromRequest
      ? 'The registry signs in at a service on another host, and this server does not send a password there'
      : 'The registry uses a token service that this server is not set up to send credentials to');
  }
  const headers: Record<string, string> = { 'user-agent': 'cargopeek' };
  let res: IncomingMessage;
  if (credential.identityToken) {
    const form = new URLSearchParams({ grant_type: 'refresh_token', client_id: 'cargopeek', refresh_token: credential.identityToken });
    if (params.service) form.set('service', params.service);
    if (params.scope) form.set('scope', params.scope);
    res = await send(realm.href, headers, scope, 'POST', form.toString());
  } else if (credential.username !== undefined) {
    if (params.service) realm.searchParams.set('service', params.service);
    if (params.scope) realm.searchParams.set('scope', params.scope);
    realm.searchParams.set('account', credential.username);
    res = await send(realm.href, { ...headers, authorization: basic(credential) }, scope);
  } else return null;
  const text = await readText(res);
  if (res.statusCode === 401 || res.statusCode === 403) {
    throw credential.fromRequest
      ? new HttpError(403, 'The registry did not accept that username and password', 'login')
      : new HttpError(403, 'The registry rejected the credentials configured on this server');
  }
  if (res.statusCode !== 200) throw new HttpError(502, `The token service answered ${res.statusCode}`);
  let body: { token?: string; access_token?: string };
  try { body = JSON.parse(text); } catch { throw new HttpError(502, 'The token service sent something that is not JSON'); }
  const token = body.token || body.access_token;
  if (!token || CONTROL.test(token)) throw new HttpError(502, 'The token service sent no token');
  return `Bearer ${token}`;
}

// Returns the first non-redirect response. With stopAtRedirect, returns
// { location } instead of following it, unless the target is a trusted host or
// the request is signed in: the browser could not reach the first, and should not
// see the address (or the signature) of the second.
async function registryGet(url: string, headers: Record<string, string>, scope: Scope, { stopAtRedirect = false, method = 'GET' as 'GET' | 'HEAD', follow = true } = {}): Promise<IncomingMessage | { location: string }> {
  let res = await send(url, headers, scope, method);
  if (res.statusCode === 401) {
    const challenge = res.headers['www-authenticate'];
    res.resume();
    let authorization = scope.credential ? await authorize(challenge, scope.credential, scope) : null;
    if (authorization) scope.credentialed = true;
    else {
      const token = await anonymousToken(challenge, scope);
      if (!token) {
        if (scope.credential?.fromRequest) throw new HttpError(403, 'The registry asks for a kind of sign-in that these credentials do not fit', 'login');
        throw new HttpError(403, scope.credential ? 'The credentials configured on this server do not fit what the registry asks for' : 'This image does not allow anonymous access');
      }
      authorization = `Bearer ${token}`;
    }
    headers = { ...headers, authorization };
    res = await send(url, headers, scope, method);
  }
  // The caller only wants the status of the first answer, redirect included.
  if (!follow) return res;
  for (let hops = 0; [301, 302, 303, 307, 308].includes(res.statusCode ?? 0); hops++) {
    res.resume();
    if (hops >= 5) throw new HttpError(502, 'Too many redirects');
    const next = checkUrl(new URL(res.headers.location!, url).href, scope);
    if (stopAtRedirect && !scope.credentialed && !isTrustedTarget(next, scope)) return { location: next.href };
    // Never forward the token to a different origin.
    if (next.origin !== new URL(url).origin) headers = { 'user-agent': 'cargopeek' };
    url = next.href;
    res = await send(url, headers, scope, method);
  }
  return res;
}

const noAccess = (scope: Scope): string => (scope.credential?.fromRequest
  ? 'The registry did not give that account access to this image'
  : 'The credentials configured on this server do not give access to this image');

const json = (status: number, body: unknown, extra: Record<string, string> = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', ...extra },
});

// Where the registry named by the user lives. A trusted host wins over the
// public rules, because the same name may also look like a public one.
function registryOrigin(host: string, policy: Policy): { origin: string; internal: boolean } | null {
  // Only the characters of a host and port, so nothing can add a path or user.
  if (/^[a-z0-9.:[\]-]{1,260}$/i.test(host)) {
    for (const scheme of ['https', 'http']) {
      let url: URL;
      try { url = new URL(`${scheme}://${host}`); } catch { continue; }
      if (trustedFor(url, policy)) return { origin: url.origin, internal: true };
    }
  }
  if (!HOST.test(host)) return null;
  try { return { origin: new URL(`https://${host}`).origin, internal: false }; } catch { return null; }
}

export function buildTarget(params: URLSearchParams, policy: Policy = STRICT): { kind: string | null; url: string; internal: boolean; origin?: string } {
  const kind = params.get('kind');
  if (kind === 'search') {
    if (!policy.search) throw new HttpError(404, 'Search is turned off on this server');
    const q = (params.get('q') || '').slice(0, 100);
    return { kind, url: `https://hub.docker.com/v2/search/repositories/?page_size=15&query=${encodeURIComponent(q)}`, internal: false };
  }
  if (kind === 'has' && !policy.bases) throw new HttpError(404, 'Base image detection is turned off on this server');
  const repo = params.get('repo') || '';
  const ref = params.get('ref') || '';
  const registry = registryOrigin(params.get('registry') || '', policy);
  if (!registry || !REPO.test(repo) || repo.length > 255) throw new HttpError(400, 'Invalid image reference');
  const { internal, origin } = registry;
  const base = `${origin}/v2/${repo}`;
  if (kind === 'manifests' && (TAG.test(ref) || DIGEST.test(ref))) return { kind, url: `${base}/manifests/${ref}`, internal, origin };
  if ((kind === 'blobs' || kind === 'has') && DIGEST.test(ref)) return { kind, url: `${base}/blobs/${ref}`, internal, origin };
  if (kind === 'tags') {
    const last = params.get('last');
    return { kind, url: `${base}/tags/list?n=200${last && TAG.test(last) ? `&last=${last}` : ''}`, internal, origin };
  }
  throw new HttpError(400, 'Invalid request');
}

// The Vercel entry point: the policy comes from the environment.
export function GET(request: Request): Promise<Response> {
  return handleRequest(request, getPolicy());
}

// Does this repository hold the blob? One HEAD request and nothing more is
// read: a registry answers 200 (or a redirect to its storage, which is not
// followed) for a blob it has under that repository, and 404 for one it does not.
// Used to tell which public repositories a layer already lives in, which is how
// the layers of an image are attributed to its base images.
// What an answer read with an account may be cached as. The operator's account gives
// answers that are the same for everyone who opens this page, so the browser may keep
// them for a while. A password typed in the page is one person's: nothing is kept, not
// even by the browser, so the layers of a private image do not stay on its disk.
const signedInCache = (scope: Scope, seconds: number): string => (scope.credential?.fromRequest ? 'private, no-store' : `private, max-age=${seconds}`);

async function hasBlob(url: string, headers: Record<string, string>, scope: Scope): Promise<Response> {
  // The browser keeps the answer too, so reloading an image asks nothing again.
  // Signed in, the answer is for this browser only: no shared cache may keep it.
  const cache = (seconds: number) => ({ 'cache-control': scope.credentialed ? signedInCache(scope, seconds) : `public, max-age=${seconds}, s-maxage=${seconds}` });
  let res: IncomingMessage;
  try {
    res = await registryGet(url, headers, scope, { method: 'HEAD', follow: false }) as IncomingMessage;
  } catch (err) {
    // A repository that wants credentials (or a name that does not exist) does
    // not hold the blob for an anonymous reader.
    if ((err as Partial<HttpError>).status === 403) return json(200, { exists: false }, cache(300));
    throw err;
  }
  res.resume();
  const code = res.statusCode ?? 0;
  if (code >= 200 && code < 400) return json(200, { exists: true }, cache(86400));
  if (code === 401 || code === 403 || code === 404) return json(200, { exists: false }, cache(300));
  if (code === 429) throw new HttpError(429, 'The registry rate limit was reached, try again later');
  throw new HttpError(502, `Registry answered ${code}`);
}

// Which part of the cache a request may use, or null for none. What the page read with an
// account of its own is one person's: it never goes in, and never comes out. What the
// gateway read for a private host, or signed in with the operator's account, is kept apart
// per registry, so it is only ever handed back for that registry. Everything else is public
// content, read anonymously, and shared.
export function cacheSpace(scope: Scope, origin: string): string | null {
  if (scope.credential?.fromRequest) return null;
  if (scope.credential || scope.internal) return `registry-${createHash('sha256').update(origin).digest('hex').slice(0, 16)}`;
  return 'public';
}

// The headers of an answer that has a body. `extra` brings what came with it. `cached` says it
// came from the cache.
function answerHeaders(kind: string | null, scope: Scope, immutable: boolean, extra: Record<string, string>, cached = false): Record<string, string> {
  // Served from the cache the registry was not asked just now, so an account that was set for
  // it counts as signed in: that is what the entry was read with.
  const signedIn = scope.credentialed || (cached && scope.credential !== undefined);
  const out: Record<string, string> = {
    // Never trust the upstream content type: registry content is untrusted.
    'content-type': kind === 'blobs' ? 'application/octet-stream' : 'application/json',
    'content-disposition': 'attachment',
    // Signed in, nothing goes to a shared cache: it would serve a private image to anyone.
    'cache-control': signedIn ? signedInCache(scope, immutable ? 86400 : 60) : immutable ? 'public, max-age=86400, s-maxage=31536000' : 'public, s-maxage=60',
    ...extra,
  };
  // The registry is one of the private hosts, or the gateway signed in to read it.
  // The page uses it to leave things that send something about the image to a third
  // party for the user to ask for.
  if (scope.internal || signedIn) out['x-cargopeek-private'] = '1';
  return out;
}

export async function handleRequest(request: Request, policy: Policy): Promise<Response> {
  try {
    // Discourages other websites from using this deployment as their proxy.
    const site = request.headers.get('sec-fetch-site');
    if (site && site !== 'same-origin') throw new HttpError(403, 'Cross-site requests are not allowed');

    // A page served under another name (a DNS rebinding attack on an internal address)
    // would look like the same origin to the browser. Where credentials are held, the
    // operator lists the names the page is served under.
    if (policy.hosts.length) {
      const host = (request.headers.get('host') ?? '').toLowerCase();
      if (!policy.hosts.some((h) => h === host || (!/:\d+$/.test(h) && h === host.replace(/:\d+$/, '')))) throw new HttpError(403, 'Host not allowed');
    }

    const params = new URL(request.url, 'http://localhost').searchParams;
    // What the page may do on this server. Nothing is fetched.
    if (params.get('kind') === 'config') return json(200, { vulnerabilities: policy.vulns, login: policy.login }, { 'cache-control': 'public, max-age=300' });
    const { kind, url, internal, origin } = buildTarget(params, policy);
    // The account is the one typed in the page when the request carries one, else the
    // operator's. It is read here for this request and goes nowhere else.
    let credential = origin ? policy.auth.find((c) => c.origin === origin) : undefined;
    const typed = request.headers.get(LOGIN_HEADER);
    if (typed && origin) {
      if (!policy.login) throw new HttpError(403, 'Signing in from the page is turned off on this server');
      credential = parseLogin(typed, origin);
    }
    const scope: Scope = { policy, internal, credential };
    const headers = { 'user-agent': 'cargopeek', accept: kind === 'manifests' ? ACCEPT : '*/*' };
    if (kind === 'has') return await hasBlob(url, headers, scope);

    // Something named by its digest never changes, so it may be kept on this server's disk
    // (when the operator turned that on) and served without asking the registry again. A
    // tag is never answered from the cache: it may point at something else tomorrow.
    const ref = params.get('ref') || '';
    const immutable = (kind === 'blobs' || kind === 'manifests') && DIGEST.test(ref);
    const space = (immutable || kind === 'manifests') && policy.cache && origin ? cacheSpace(scope, origin) : null;
    if (space && immutable) {
      const hit = await policy.cache!.open(space, ref).catch(() => null);
      if (hit) return new Response(Readable.toWeb(hit.stream) as unknown as ReadableStream, { status: 200, headers: answerHeaders(kind, scope, immutable, { 'content-length': String(hit.size), 'docker-content-digest': ref, 'x-cargopeek-cache': 'hit' }, true) });
    }
    // Handing the browser the address of the storage would leave nothing to keep: the
    // gateway reads the blob itself when it has a place to put it.
    const direct = kind === 'blobs' && params.get('direct') === '1' && !(space && immutable);
    const res = await registryGet(url, headers, scope, { stopAtRedirect: direct });
    if ('location' in res) return json(200, { location: res.location }, { 'cache-control': 'no-store' });

    if (res.statusCode !== 200) {
      res.resume();
      const messages: Record<number, string> = {
        401: scope.credentialed ? noAccess(scope) : 'This image does not allow anonymous access',
        403: scope.credentialed ? noAccess(scope) : 'Access denied by the registry',
        404: 'Image, tag or blob not found',
        429: 'The registry rate limit was reached, try again later',
      };
      const code = res.statusCode ?? 0;
      throw new HttpError(messages[code] ? code : 502, messages[code] || `Registry answered ${code}`, scope.credentialed && scope.credential?.fromRequest && (code === 401 || code === 403) ? 'login' : undefined);
    }

    const extra: Record<string, string> = {};
    for (const name of ['content-length', 'docker-content-digest', 'link']) {
      const value = res.headers[name];
      if (value) extra[name] = String(value);
    }
    let body: Readable = res;
    // What is kept, and under which digest. A digest asked for is the name. A manifest read
    // by tag is kept too, under the digest the registry says it has (checked against the
    // bytes like any other), so that build can still be opened by digest after the tag moves
    // on. The tag itself is never answered from the cache.
    const said = String(res.headers['docker-content-digest'] ?? '');
    const keepAs = !space ? null : immutable ? ref : DIGEST.test(said) ? said : null;
    const length = res.headers['content-length'] ? Number(res.headers['content-length']) : null;
    // A manifest is small. One with no length, or too long, is not worth the risk of filling the disk.
    const sized = length !== null && Number.isSafeInteger(length) && length >= 0 ? length : null;
    if (space && immutable) extra['x-cargopeek-cache'] = 'miss';
    if (keepAs && (kind !== 'manifests' || (sized !== null && sized <= MAX_MANIFEST))) {
      const keep = policy.cache!.store(space!, keepAs, sized);
      // The copy on disk is made while the bytes go to the page. If the page goes away, the
      // upstream download stops and the partial copy is dropped.
      if (keep) { pipeline(res, keep, () => {}); body = keep; }
    }
    return new Response(Readable.toWeb(body) as unknown as ReadableStream, { status: 200, headers: answerHeaders(kind, scope, immutable, extra) });
  } catch (err) {
    const { status, message } = err as Partial<HttpError>;
    if (!status) console.error('gateway:', err);
    const { code } = err as Partial<HttpError>;
    return json(status || 502, { error: status ? message : 'Could not reach the registry', ...(status && code ? { code } : {}) });
  }
}
