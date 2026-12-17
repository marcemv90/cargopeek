/// <reference types="node" />
// Stateless gateway to public OCI registries. Needed because most registries
// do not send CORS headers. Anonymous access only: no credentials are ever
// accepted from the client.
//
// By default only public HTTPS hosts are reachable. The operator of a
// self-hosted instance can name private registries with CARGOPEEK_PRIVATE_HOSTS
// (see docs/self-hosting/private-registries.md). Without it the behavior is
// the same as on the public deployment.
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import type { IncomingMessage } from 'node:http';
import { Readable } from 'node:stream';

const REPO = /^[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*(?:\/[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*)*$/;
const TAG = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
const DIGEST = /^sha256:[a-f0-9]{64}$/;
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
}

// What the public deployment uses: nothing is trusted.
export const STRICT: Policy = { trusted: [], search: true, bases: true, vulns: true };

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

export function policyFromEnv(env: Record<string, string | undefined> = process.env): Policy {
  return {
    trusted: parseTrusted(env.CARGOPEEK_PRIVATE_HOSTS),
    search: !/^(1|true|yes|on)$/i.test((env.CARGOPEEK_DISABLE_SEARCH ?? '').trim()),
    bases: !/^(1|true|yes|on)$/i.test((env.CARGOPEEK_DISABLE_BASES ?? '').trim()),
    vulns: !/^(1|true|yes|on)$/i.test((env.CARGOPEEK_DISABLE_VULNS ?? '').trim()),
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
  constructor(status: number, message: string) { super(message); this.status = status; }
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

function send(url: string, headers: Record<string, string>, scope: Scope, method: 'GET' | 'HEAD' = 'GET'): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const target = checkUrl(url, scope);
    // Trusted hosts may be private, so their addresses are not checked.
    const lookup = isTrustedTarget(target, scope) ? undefined : safeLookup;
    const req = (target.protocol === 'http:' ? http : https).request(target, { method, headers, lookup, timeout: 20000 }, resolve);
    req.on('timeout', () => req.destroy(new HttpError(504, 'Registry timed out')));
    req.on('error', reject);
    req.end();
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

// Returns the first non-redirect response. With stopAtRedirect, returns
// { location } instead of following it, unless the target is a trusted host:
// the browser could not reach it, and it should not see its address.
async function registryGet(url: string, headers: Record<string, string>, scope: Scope, { stopAtRedirect = false, method = 'GET' as 'GET' | 'HEAD', follow = true } = {}): Promise<IncomingMessage | { location: string }> {
  let res = await send(url, headers, scope, method);
  if (res.statusCode === 401) {
    const token = await anonymousToken(res.headers['www-authenticate'], scope);
    res.resume();
    if (!token) throw new HttpError(403, 'This image does not allow anonymous access');
    headers = { ...headers, authorization: `Bearer ${token}` };
    res = await send(url, headers, scope, method);
  }
  // The caller only wants the status of the first answer, redirect included.
  if (!follow) return res;
  for (let hops = 0; [301, 302, 303, 307, 308].includes(res.statusCode ?? 0); hops++) {
    res.resume();
    if (hops >= 5) throw new HttpError(502, 'Too many redirects');
    const next = checkUrl(new URL(res.headers.location!, url).href, scope);
    if (stopAtRedirect && !isTrustedTarget(next, scope)) return { location: next.href };
    // Never forward the token to a different host.
    if (next.host !== new URL(url).host) headers = { 'user-agent': 'cargopeek' };
    url = next.href;
    res = await send(url, headers, scope, method);
  }
  return res;
}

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
  return HOST.test(host) ? { origin: `https://${host}`, internal: false } : null;
}

export function buildTarget(params: URLSearchParams, policy: Policy = STRICT): { kind: string | null; url: string; internal: boolean } {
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
  const { internal } = registry;
  const base = `${registry.origin}/v2/${repo}`;
  if (kind === 'manifests' && (TAG.test(ref) || DIGEST.test(ref))) return { kind, url: `${base}/manifests/${ref}`, internal };
  if ((kind === 'blobs' || kind === 'has') && DIGEST.test(ref)) return { kind, url: `${base}/blobs/${ref}`, internal };
  if (kind === 'tags') {
    const last = params.get('last');
    return { kind, url: `${base}/tags/list?n=200${last && TAG.test(last) ? `&last=${last}` : ''}`, internal };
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
async function hasBlob(url: string, headers: Record<string, string>, scope: Scope): Promise<Response> {
  // The browser keeps the answer too, so reloading an image asks nothing again.
  const cache = (seconds: number) => ({ 'cache-control': `public, max-age=${seconds}, s-maxage=${seconds}` });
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

export async function handleRequest(request: Request, policy: Policy): Promise<Response> {
  try {
    // Discourages other websites from using this deployment as their proxy.
    const site = request.headers.get('sec-fetch-site');
    if (site && site !== 'same-origin') throw new HttpError(403, 'Cross-site requests are not allowed');

    const params = new URL(request.url, 'http://localhost').searchParams;
    // What the page may do on this server. Nothing is fetched.
    if (params.get('kind') === 'config') return json(200, { vulnerabilities: policy.vulns }, { 'cache-control': 'public, max-age=300' });
    const { kind, url, internal } = buildTarget(params, policy);
    const scope: Scope = { policy, internal };
    const headers = { 'user-agent': 'cargopeek', accept: kind === 'manifests' ? ACCEPT : '*/*' };
    if (kind === 'has') return await hasBlob(url, headers, scope);
    const direct = kind === 'blobs' && params.get('direct') === '1';
    const res = await registryGet(url, headers, scope, { stopAtRedirect: direct });
    if ('location' in res) return json(200, { location: res.location }, { 'cache-control': 'no-store' });

    if (res.statusCode !== 200) {
      res.resume();
      const messages: Record<number, string> = { 401: 'This image does not allow anonymous access', 403: 'Access denied by the registry', 404: 'Image, tag or blob not found', 429: 'The registry rate limit was reached, try again later' };
      const code = res.statusCode ?? 0;
      throw new HttpError(messages[code] ? code : 502, messages[code] || `Registry answered ${code}`);
    }

    const immutable = kind === 'blobs' || (params.get('ref') || '').startsWith('sha256:');
    const out: Record<string, string> = {
      // Never trust the upstream content type: registry content is untrusted.
      'content-type': kind === 'blobs' ? 'application/octet-stream' : 'application/json',
      'content-disposition': 'attachment',
      'cache-control': immutable ? 'public, max-age=86400, s-maxage=31536000' : 'public, s-maxage=60',
    };
    for (const name of ['content-length', 'docker-content-digest', 'link']) {
      const value = res.headers[name];
      if (value) out[name] = String(value);
    }
    // The registry is one of the private hosts. The page uses it to leave things that
    // send something about the image to a third party for the user to ask for.
    if (internal) out['x-cargopeek-private'] = '1';
    return new Response(Readable.toWeb(res) as unknown as ReadableStream, { status: 200, headers: out });
  } catch (err) {
    const { status, message } = err as Partial<HttpError>;
    if (!status) console.error('gateway:', err);
    return json(status || 502, { error: status ? message : 'Could not reach the registry' });
  }
}
