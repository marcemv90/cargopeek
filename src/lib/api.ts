// Calls to our own gateway.
import type { ImageConfig, Manifest } from './image';
import type { ImageRef } from './ref';

export type ApiKind = 'search' | 'manifests' | 'blobs' | 'tags' | 'has' | 'config';

export function apiUrl(kind: ApiKind, ref: Pick<ImageRef, 'registry' | 'repo'> | null, extra: Record<string, string> = {}): string {
  const params = new URLSearchParams({ kind, ...(ref ? { registry: ref.registry, repo: ref.repo } : {}), ...extra });
  return `/api/registry?${params}`;
}

export async function apiFetch(url: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, init);
  if (res.ok) return res;
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  throw new Error(body.error || `Request failed (${res.status})`);
}

export const getManifest = async (ref: ImageRef, reference: string): Promise<{ body: Manifest; digest: string | null; private: boolean }> => {
  const res = await apiFetch(apiUrl('manifests', ref, { ref: reference }));
  return { body: (await res.json()) as Manifest, digest: res.headers.get('docker-content-digest'), private: res.headers.get('x-cargopeek-private') === '1' };
};

// What this server lets the page do, as the operator set it.
export interface Features {
  // The page may check the packages of an image against OSV.dev without being asked.
  vulnerabilities: boolean;
}

export async function getFeatures(): Promise<Features> {
  const body = (await (await apiFetch(apiUrl('config', null))).json()) as { vulnerabilities?: unknown };
  return { vulnerabilities: body.vulnerabilities === true };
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
