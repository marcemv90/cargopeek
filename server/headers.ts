// Production security headers, read from the same file Vercel uses, so the
// two deployments cannot drift apart.
import vercel from '../vercel.json' with { type: 'json' };

export const securityHeaders: Record<string, string> = Object.fromEntries(
  vercel.headers[0].headers.map(({ key, value }) => [key, value]),
);
