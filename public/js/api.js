// Calls to our own gateway.
export function apiUrl(kind, ref, extra = {}) {
  const params = new URLSearchParams({ kind, ...(ref ? { registry: ref.registry, repo: ref.repo } : {}), ...extra });
  return `/api/registry?${params}`;
}

export async function apiFetch(url, init) {
  const res = await fetch(url, init);
  if (res.ok) return res;
  const body = await res.json().catch(() => ({}));
  throw new Error(body.error || `Request failed (${res.status})`);
}

export const getManifest = async (ref, reference) => {
  const res = await apiFetch(apiUrl('manifests', ref, { ref: reference }));
  return { body: await res.json(), digest: res.headers.get('docker-content-digest') };
};

export const getJsonBlob = async (ref, digest) => (await apiFetch(apiUrl('blobs', ref, { ref: digest }))).json();

// Downloads straight from the registry storage when it allows CORS, which
// avoids spending the hosting transfer quota. Falls back to the gateway.
export async function openBlob(ref, digest, signal) {
  try {
    const res = await apiFetch(apiUrl('blobs', ref, { ref: digest, direct: '1' }), { signal });
    if (res.headers.get('content-type')?.startsWith('application/octet-stream')) return res.body;
    const { location } = await res.json();
    const direct = await fetch(location, { signal, referrerPolicy: 'no-referrer' });
    if (direct.ok) return direct.body;
  } catch (err) {
    if (signal?.aborted) throw err;
  }
  return (await apiFetch(apiUrl('blobs', ref, { ref: digest }), { signal })).body;
}
