// Calls to our own gateway.
import type { ImageConfig, Manifest } from './image';
import { LOGIN_HEADER, authHeader, signOut } from './login';
import type { ImageRef } from './ref';

export type ApiKind = 'search' | 'manifests' | 'blobs' | 'tags' | 'has' | 'config';

export function apiUrl(kind: ApiKind, ref: Pick<ImageRef, 'registry' | 'repo'> | null, extra: Record<string, string> = {}): string {
  const params = new URLSearchParams({ kind, ...(ref ? { registry: ref.registry, repo: ref.repo } : {}), ...extra });
  return `/api/registry?${params}`;
}

// What the gateway answered when it did not give what was asked. `code` is `login` when the
// account typed in the page is the problem (not accepted, or no access to this image).
export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
    this.name = 'ApiError';
  }
}

// The registry a gateway request is for, or null for one that is not for a registry (the
// search, the features of the server).
function registryOf(url: string): string | null {
  if (!url.startsWith('/api/registry?')) return null;
  return new URLSearchParams(url.slice(url.indexOf('?') + 1)).get('registry');
}

// The one place that calls the gateway. When the person signed in to the registry of the
// request, the account goes along in a header of this request only: never in the address, and
// never to another registry or to anything that is not our gateway.
export async function apiFetch(url: string, init?: RequestInit): Promise<Response> {
  const registry = registryOf(url);
  const login = registry ? authHeader(registry) : undefined;
  let options = init;
  if (login) {
    const headers = new Headers(init?.headers);
    headers.set(LOGIN_HEADER, login);
    options = { ...init, headers };
  }
  const res = await fetch(url, options);
  if (res.ok) return res;
  const body = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
  const code = typeof body.code === 'string' ? body.code : undefined;
  // An account the registry does not take is forgotten at once, so it is not sent again. Only
  // for the image itself: a lookup in another repository of the same registry (the base image
  // search) that the account cannot read says nothing about the account.
  if (login && registry && code === 'login' && /[?&]kind=(manifests|blobs)(&|$)/.test(url)) signOut(registry);
  throw new ApiError(body.error || `Request failed (${res.status})`, res.status, code);
}

export const getManifest = async (ref: ImageRef, reference: string): Promise<{ body: Manifest; digest: string | null; private: boolean }> => {
  const res = await apiFetch(apiUrl('manifests', ref, { ref: reference }));
  return { body: (await res.json()) as Manifest, digest: res.headers.get('docker-content-digest'), private: res.headers.get('x-cargopeek-private') === '1' };
};

// What this server lets the page do, as the operator set it.
export interface Features {
  // The page may check the packages of an image against OSV.dev without being asked.
  vulnerabilities: boolean;
  // The page may ask for a username and password or a token to open an image.
  login: boolean;
}

export async function getFeatures(): Promise<Features> {
  const body = (await (await apiFetch(apiUrl('config', null))).json()) as { vulnerabilities?: unknown; login?: unknown };
  return { vulnerabilities: body.vulnerabilities === true, login: body.login === true };
}

export const getImageConfig = async (ref: ImageRef, digest: string): Promise<ImageConfig> =>
  (await (await apiFetch(apiUrl('blobs', ref, { ref: digest }))).json()) as ImageConfig;

// Downloads straight from the registry storage when it allows CORS, which
// avoids spending the hosting transfer quota. Falls back to the gateway.
export async function openBlob(ref: ImageRef, digest: string, signal?: AbortSignal): Promise<ReadableStream<Uint8Array>> {
  try {
    const res = await apiFetch(apiUrl('blobs', ref, { ref: digest, direct: '1' }), { signal });
    if (res.headers.get('content-type')?.startsWith('application/octet-stream')) return res.body!;
    const { location } = (await res.json()) as { location: string };
    const direct = await fetch(location, { signal, referrerPolicy: 'no-referrer' });
    if (direct.ok) return direct.body!;
  } catch (err) {
    if (signal?.aborted) throw err;
  }
  return (await apiFetch(apiUrl('blobs', ref, { ref: digest }), { signal })).body!;
}

// Does this repository hold the blob? One HEAD request on the gateway's side.
export async function hasBlob(repo: Pick<ImageRef, 'registry' | 'repo'>, digest: string, signal?: AbortSignal): Promise<boolean> {
  const res = await apiFetch(apiUrl('has', repo, { ref: digest }), { signal });
  return ((await res.json()) as { exists?: boolean }).exists === true;
}
