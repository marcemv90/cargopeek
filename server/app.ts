// The self-hosted server: the built frontend plus the gateway at /api/registry,
// in one process with no dependencies. Used by the Docker image.
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { brotliCompress, constants, gzip } from 'node:zlib';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { handleRequest } from '../api/registry.ts';
import type { Policy } from '../api/registry.ts';
import { sendResponse, toRequest } from './adapter.ts';

export interface AppOptions {
  // Directory with the built frontend (the output of `npm run build`).
  dist: string;
  // Sent with every response.
  headers: Record<string, string>;
  policy: Policy;
  log?: (line: string) => void;
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2', '.map': 'application/json; charset=utf-8',
};
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.txt', '.webmanifest', '.map']);

const gzipAsync = promisify(gzip);
const brotliAsync = promisify(brotliCompress);

export function createApp({ dist, headers, policy, log = () => {} }: AppOptions): Server {
  const root = resolve(dist);
  // Compressed copies of the few static files, made on first request.
  const compressed = new Map<string, Promise<Buffer>>();

  const plain = (res: ServerResponse, status: number, body: string, extra: Record<string, string> = {}) => {
    res.writeHead(status, { ...headers, 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...extra });
    res.end(body);
  };

  async function serveStatic(req: IncomingMessage, res: ServerResponse, pathname: string): Promise<void> {
    let decoded: string;
    try { decoded = decodeURIComponent(pathname); } catch { return plain(res, 400, 'Bad request'); }
    // No dotfiles, and nothing outside the directory.
    if (decoded.includes('\0') || decoded.split('/').some((part) => part.startsWith('.'))) return plain(res, 404, 'Not found');
    const file = resolve(root, `.${decoded === '/' ? '/index.html' : decoded}`);
    if (file !== root && !file.startsWith(root + sep)) return plain(res, 404, 'Not found');
    const info = await stat(file).catch(() => null);
    if (!info?.isFile()) return plain(res, 404, 'Not found');

    const ext = extname(file).toLowerCase();
    const etag = `W/"${info.size.toString(16)}-${Math.round(info.mtimeMs).toString(16)}"`;
    const out: Record<string, string> = {
      ...headers,
      'content-type': TYPES[ext] ?? 'application/octet-stream',
      etag,
      // Built files in /assets carry a content hash in their name.
      'cache-control': decoded.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    };
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, out);
      return void res.end();
    }

    const accept = String(req.headers['accept-encoding'] ?? '');
    const encoding = COMPRESSIBLE.has(ext) && info.size > 1024 ? (/\bbr\b/.test(accept) ? 'br' : /\bgzip\b/.test(accept) ? 'gzip' : null) : null;
    if (COMPRESSIBLE.has(ext)) out.vary = 'Accept-Encoding';
    if (encoding) {
      const key = `${encoding}:${file}:${etag}`;
      if (!compressed.has(key)) {
        compressed.set(key, readFile(file).then((data) => (encoding === 'br'
          ? brotliAsync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } })
          : gzipAsync(data, { level: 9 }))));
      }
      const body = await compressed.get(key)!;
      res.writeHead(200, { ...out, 'content-encoding': encoding, 'content-length': String(body.length) });
      return void res.end(req.method === 'HEAD' ? undefined : body);
    }
    res.writeHead(200, { ...out, 'content-length': String(info.size) });
    if (req.method === 'HEAD') return void res.end();
    createReadStream(file).on('error', () => res.destroy()).pipe(res);
  }

  async function serveApi(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const started = Date.now();
    const response = await handleRequest(toRequest(req), policy);
    const p = url.searchParams;
    let line = `api ${p.get('kind') ?? '-'} ${p.get('registry') ?? ''}/${p.get('repo') ?? ''} ${p.get('ref') ?? ''} -> ${response.status} ${Date.now() - started}ms`;
    // Only said where the cache was asked: from disk, or read from the registry and kept.
    const cached = response.headers.get('x-cargopeek-cache');
    if (cached) line += ` cache ${cached}`;
    if (response.status >= 400) {
      // The reason is in the small JSON body; operators need it in the logs.
      const reason = await response.clone().json().then((b: { error?: string }) => b.error, () => undefined);
      if (reason) line += ` (${reason})`;
    }
    log(line);
    sendResponse(response, res, headers);
  }

  return createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const done = (err: unknown) => {
      log(`error ${url.pathname}: ${err instanceof Error ? err.message : String(err)}`);
      if (!res.headersSent) plain(res, 500, 'Internal error');
      else res.destroy();
    };
    if (req.method !== 'GET' && req.method !== 'HEAD') return plain(res, 405, 'Method not allowed', { allow: 'GET, HEAD' });
    if (url.pathname === '/healthz') return plain(res, 200, 'ok');
    if (url.pathname === '/api/registry') {
      if (req.method === 'HEAD') return plain(res, 405, 'Method not allowed', { allow: 'GET' });
      serveApi(req, res, url).catch(done);
      return;
    }
    serveStatic(req, res, url.pathname).catch(done);
  });
}
