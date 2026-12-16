// Local development server without the Vercel CLI: node dev.mjs
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { GET } from './api/registry.js';

const root = fileURLToPath(new URL('./public', import.meta.url));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
// Same security headers as production, so CSP problems show up locally.
const { headers } = JSON.parse(await readFile(new URL('./vercel.json', import.meta.url), 'utf8'));
const security = Object.fromEntries(headers[0].headers.map((h) => [h.key, h.value]));
const port = Number(process.env.PORT || 3000);

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  for (const [key, value] of Object.entries(security)) res.setHeader(key, value);
  if (url.pathname === '/api/registry') {
    const response = await GET(new Request(url, { headers: req.headers }));
    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (!response.body) return res.end();
    return Readable.fromWeb(response.body).on('error', () => res.destroy()).pipe(res);
  }
  const path = join(root, normalize(url.pathname === '/' ? '/index.html' : url.pathname));
  try {
    const body = await readFile(path);
    res.writeHead(200, { 'content-type': types[extname(path)] || 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
}).listen(port, () => console.log(`http://localhost:${port}`));
