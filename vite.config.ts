import type { Connect, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { GET } from './api/registry.ts';
import { sendResponse, toRequest } from './server/adapter.ts';
import { securityHeaders } from './server/headers.ts';

// Serves api/registry.ts at /api/registry, the same URL Vercel uses. Editing
// the gateway restarts the server, because the config imports it.
const gateway: Connect.NextHandleFunction = (req, res, next) => {
  if (new URL(req.url ?? '/', 'http://localhost').pathname !== '/api/registry') return next();
  GET(toRequest(req)).then((response) => sendResponse(response, res), next);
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
        for (const [key, value] of Object.entries(securityHeaders)) res.setHeader(key, value);
        next();
      });
      server.middlewares.use(gateway);
    },
  };
}

export default defineConfig(({ isSsrBuild }) => ({
  plugins: [react(), cargopeek()],
  // Layer decoding runs in a module worker.
  worker: { format: 'es' },
  // `npm run build:server` builds the self-hosted server, which has no use for
  // the static files in public/.
  build: { copyPublicDir: !isSsrBuild },
  test: { include: ['test/**/*.test.ts'] },
}));
