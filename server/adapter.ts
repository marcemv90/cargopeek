// Bridges Node's HTTP objects and the web-standard Request and Response that
// the gateway uses. Shared by the dev server (vite.config.ts) and the
// self-hosted server.
import { pipeline, Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';

export function toRequest(req: IncomingMessage): Request {
  const init = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) value.forEach((v) => init.append(name, v));
    else if (value !== undefined) init.set(name, value);
  }
  return new Request(new URL(req.url ?? '/', 'http://localhost'), { headers: init });
}

// Extra headers are applied first, so the response's own headers win.
export function sendResponse(response: Response, res: ServerResponse, extra: Record<string, string> = {}): void {
  res.writeHead(response.status, { ...extra, ...Object.fromEntries(response.headers) });
  if (!response.body) return void res.end();
  // pipeline stops the upstream download when the browser goes away.
  pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), res, () => {});
}
