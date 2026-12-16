import { readFileSync } from 'node:fs';
import { pipeline, Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import react from '@vitejs/plugin-react';
import type { Connect, Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { GET } from './api/registry.ts';

// Production security headers, read from the same file Vercel uses.
const { headers } = JSON.parse(readFileSync(new URL('./vercel.json', import.meta.url), 'utf8')) as {
  headers: { headers: { key: string; value: string }[] }[];
};
const security = headers[0].headers;

function toRequest(req: IncomingMessage): Request {
  const init = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) value.forEach((v) => init.append(name, v));
    else if (value !== undefined) init.set(name, value);
  }
  return new Request(new URL(req.url ?? '/', 'http://localhost'), { headers: init });
}

async function send(response: Response, res: ServerResponse) {
  res.writeHead(response.status, Object.fromEntries(response.headers));
  if (!response.body) return void res.end();
  // pipeline stops the upstream download when the browser goes away.
  pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), res, () => {});
}

// Serves api/registry.ts at /api/registry, the same URL Vercel uses. Editing
// the gateway restarts the server, because the config imports it.
const gateway: Connect.NextHandleFunction = (req, res, next) => {
  if (new URL(req.url ?? '/', 'http://localhost').pathname !== '/api/registry') return next();
  GET(toRequest(req)).then((response) => send(response, res), next);
};

function cargopeek(): Plugin {
  return {
    name: 'cargopeek',
    configureServer(server) {
      // No CSP in dev: Vite's HMR needs inline scripts and styles. Check the
      // policy against the production build with `npm run preview`.
      server.middlewares.use(gateway);
    },
    configurePreviewServer(server) {
      server.middlewares.use((_req, res, next) => {
        for (const { key, value } of security) res.setHeader(key, value);
        next();
      });
      server.middlewares.use(gateway);
    },
  };
}

export default defineConfig({
  plugins: [react(), cargopeek()],
  // Layer decoding runs in a module worker.
  worker: { format: 'es' },
  test: { include: ['test/**/*.test.ts'] },
});
