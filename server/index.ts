// Entry point of the self-hosted server. Settings come from the environment;
// see docs/self-hosting/configuration.md.
import { fileURLToPath } from 'node:url';
import { getPolicy } from '../api/registry.ts';
import { createApp } from './app.ts';
import { cacheFromEnv, formatBytes } from './cache.ts';
import { securityHeaders } from './headers.ts';

const stamp = (line: string) => console.log(`${new Date().toISOString()} ${line}`);

let policy;
let cache;
try {
  policy = getPolicy();
  // Off unless CARGOPEEK_CACHE_DIR is set. It is added here and not in the policy, so the
  // Vercel entry of the gateway never has one.
  cache = cacheFromEnv(process.env, stamp);
  if (cache) policy = { ...policy, cache };
} catch (err) {
  console.error(`cargopeek: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}

const port = Number(process.env.PORT || 8080);
const host = process.env.HOST || '0.0.0.0';
// dist/ sits next to dist-server/ (and next to server/ when run from source).
const dist = process.env.CARGOPEEK_DIST || fileURLToPath(new URL('../dist', import.meta.url));

const server = createApp({ dist, headers: securityHeaders, policy, log: stamp });
server.listen(port, host, () => {
  stamp(`cargopeek listening on http://${host}:${port}`);
  if (policy.auth.length) {
    // Hosts and kinds only: never a value.
    const kind = (c: (typeof policy.auth)[number]) => (c.registryToken ? 'token' : c.identityToken ? 'refresh token' : 'user and password');
    stamp(`registry credentials: ${policy.auth.map((c) => `${new URL(c.origin).host} (${kind(c)})`).join(', ')}`);
    if (!policy.hosts.length) stamp('warning: anyone who can open this page can read what those credentials can read. Set CARGOPEEK_ALLOWED_HOSTS and put the page behind your own sign-in (see docs/self-hosting/private-registries.md)');
  }
  stamp(cache
    ? `image cache: ${cache.dir}, ${cache.entries} entries (${formatBytes(cache.size)}), limit ${cache.maxBytes === null ? 'none' : formatBytes(cache.maxBytes)}`
    : 'image cache: off (set CARGOPEEK_CACHE_DIR to keep what is read by digest)');
  stamp(`private hosts: ${policy.trusted.length ? policy.trusted.map((t) => `${t.http ? 'http://' : ''}${t.wildcard ? '*.' : ''}${t.host}:${t.port}`).join(', ') : 'none'}; sign-in from the page: ${policy.login ? 'on' : 'off'}; search: ${policy.search ? 'on' : 'off'}; bases: ${policy.bases ? 'on' : 'off'}; vulnerabilities: ${policy.vulns ? 'on' : 'off'}`);
});

// Docker sends SIGTERM on stop. Finish open downloads, but not forever.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    stamp(`${signal}, shutting down`);
    server.close(() => process.exit(0));
    server.closeIdleConnections();
    setTimeout(() => process.exit(0), 10_000).unref();
  });
}
