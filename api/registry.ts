/// <reference types="node" />
// Stateless gateway to public OCI registries. Needed because most registries
// do not send CORS headers. Anonymous access only: no credentials are ever
// accepted from the client.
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

export function checkUrl(value: string): URL {
  const url = new URL(value);
  const port = Number(url.port || 443);
  if (url.protocol !== 'https:' || url.username || url.password) throw new HttpError(400, 'Only plain HTTPS URLs are allowed');
  if (!HOST.test(url.host) || /\.(local|internal|localhost)(:|$)/i.test(url.host)) throw new HttpError(400, 'Host not allowed');
  if (port !== 443 && port < 1024) throw new HttpError(400, 'Port not allowed');
  return url;
}

function send(url: string, headers: Record<string, string>): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const req = https.get(checkUrl(url), { headers, lookup: safeLookup, timeout: 20000 }, resolve);
    req.on('timeout', () => req.destroy(new HttpError(504, 'Registry timed out')));
    req.on('error', reject);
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

async function anonymousToken(challenge: string | undefined): Promise<string | null> {
  if (!/^Bearer /i.test(challenge || '')) return null;
  const params: Record<string, string> = Object.fromEntries([...challenge!.matchAll(/(\w+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
  if (!params.realm) return null;
  const url = checkUrl(params.realm);
  if (params.service) url.searchParams.set('service', params.service);
  if (params.scope) url.searchParams.set('scope', params.scope);
  const res = await send(url.href, { 'user-agent': 'cargopeek' });
  const text = await readText(res);
  if (res.statusCode !== 200) return null;
  const body = JSON.parse(text) as { token?: string; access_token?: string };
  return body.token || body.access_token || null;
}

// Returns the first non-redirect response. With stopAtRedirect, returns
// { location } instead of following it.
async function registryGet(url: string, headers: Record<string, string>, { stopAtRedirect = false } = {}): Promise<IncomingMessage | { location: string }> {
  let res = await send(url, headers);
  if (res.statusCode === 401) {
    const token = await anonymousToken(res.headers['www-authenticate']);
    res.resume();
    if (!token) throw new HttpError(403, 'This image does not allow anonymous access');
    headers = { ...headers, authorization: `Bearer ${token}` };
    res = await send(url, headers);
  }
  for (let hops = 0; [301, 302, 303, 307, 308].includes(res.statusCode ?? 0); hops++) {
    res.resume();
    if (hops >= 5) throw new HttpError(502, 'Too many redirects');
    const next = checkUrl(new URL(res.headers.location!, url).href);
    if (stopAtRedirect) return { location: next.href };
    // Never forward the token to a different host.
    if (next.host !== new URL(url).host) headers = { 'user-agent': 'cargopeek' };
    url = next.href;
    res = await send(url, headers);
  }
  return res;
}

const json = (status: number, body: unknown, extra: Record<string, string> = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', ...extra },
});

export function buildTarget(params: URLSearchParams): { kind: string | null; url: string } {
  const kind = params.get('kind');
  if (kind === 'search') {
    const q = (params.get('q') || '').slice(0, 100);
    return { kind, url: `https://hub.docker.com/v2/search/repositories/?page_size=15&query=${encodeURIComponent(q)}` };
  }
  const host = params.get('registry') || '';
  const repo = params.get('repo') || '';
  const ref = params.get('ref') || '';
  if (!HOST.test(host) || !REPO.test(repo) || repo.length > 255) throw new HttpError(400, 'Invalid image reference');
  const base = `https://${host}/v2/${repo}`;
  if (kind === 'manifests' && (TAG.test(ref) || DIGEST.test(ref))) return { kind, url: `${base}/manifests/${ref}` };
  if (kind === 'blobs' && DIGEST.test(ref)) return { kind, url: `${base}/blobs/${ref}` };
  if (kind === 'tags') {
    const last = params.get('last');
    return { kind, url: `${base}/tags/list?n=200${last && TAG.test(last) ? `&last=${last}` : ''}` };
  }
  throw new HttpError(400, 'Invalid request');
}

export async function GET(request: Request): Promise<Response> {
  try {
    // Discourages other websites from using this deployment as their proxy.
    const site = request.headers.get('sec-fetch-site');
    if (site && site !== 'same-origin') throw new HttpError(403, 'Cross-site requests are not allowed');

    const params = new URL(request.url, 'http://localhost').searchParams;
    const { kind, url } = buildTarget(params);
    const headers = { 'user-agent': 'cargopeek', accept: kind === 'manifests' ? ACCEPT : '*/*' };
    const direct = kind === 'blobs' && params.get('direct') === '1';
    const res = await registryGet(url, headers, { stopAtRedirect: direct });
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
    return new Response(Readable.toWeb(res) as unknown as ReadableStream, { status: 200, headers: out });
  } catch (err) {
    const { status, message } = err as Partial<HttpError>;
    return json(status || 502, { error: status ? message : 'Could not reach the registry' });
  }
}
