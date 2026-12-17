import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { buildTarget, checkUrl, isPublicAddress, GET } from '../api/registry';
import { createTree, applyLayer, computeSizes, findNode, formatMode } from '../src/lib/fs';
import { buildSteps, cleanCommand } from '../src/lib/image';
import { forgetImages, loadImage } from '../src/lib/load';
import { imageLink } from '../src/links';
import { parseRef, formatRef } from '../src/lib/ref';
import { readTar } from '../src/lib/tar';
import type { TarEntry } from '../src/lib/tar';

test('parses image references', () => {
  expect(parseRef('nginx')).toEqual({ registry: 'registry-1.docker.io', repo: 'library/nginx', tag: 'latest', digest: null });
  const ref = parseRef('code.europa.eu:4567/edelivery/docker/domibus-mysql8:5.2.1-JEE10')!;
  expect(ref.registry).toBe('code.europa.eu:4567');
  expect(ref.repo).toBe('edelivery/docker/domibus-mysql8');
  expect(ref.tag).toBe('5.2.1-JEE10');
  expect(formatRef(ref)).toBe('code.europa.eu:4567/edelivery/docker/domibus-mysql8:5.2.1-JEE10');
});

test('image links keep the name readable and still round-trip', () => {
  expect(imageLink('nginx:latest')).toBe('/image?ref=nginx:latest');
  const long = 'code.europa.eu:4567/edelivery/docker/domibus-mysql8:5.2.1-JEE10';
  expect(imageLink(long)).toBe(`/image?ref=${long}`);
  expect(imageLink('nginx:latest', { platform: 'linux/arm64' })).toBe('/image?ref=nginx:latest&platform=linux/arm64');
  const digest = `ghcr.io/org/app@sha256:${'a'.repeat(64)}`;
  expect(imageLink(digest)).toBe(`/image?ref=${digest}`);

  // What the router does with the query: the same value comes back from the
  // readable form and from an older link written with percent-encoding.
  const read = (url: string) => new URL(url, 'http://x').searchParams;
  expect(read(imageLink(long)).get('ref')).toBe(long);
  expect(read('/image?ref=nginx%3Alatest&platform=linux%2Farm64').get('ref')).toBe('nginx:latest');
  expect(read('/image?ref=nginx%3Alatest&platform=linux%2Farm64').get('platform')).toBe('linux/arm64');

  // Registry text is untrusted: everything that is not a name character stays
  // encoded, so it cannot end the value, add a parameter or start a fragment.
  const hostile = 'a:b/c@d&platform=x#frag?q=1 %3A%2F+';
  const url = imageLink(hostile);
  expect(url).toBe('/image?ref=a:b/c@d%26platform%3Dx%23frag%3Fq%3D1+%253A%252F%2B');
  expect(url).not.toMatch(/[&#?].*[&#?]/s);
  const params = read(url);
  expect([...params.keys()]).toEqual(['ref']);
  expect(params.get('ref')).toBe(hostile);
});

test('reads GNU and PAX tar archives, including long names', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tar-'));
  const long = 'd'.repeat(120);
  mkdirSync(join(dir, long));
  writeFileSync(join(dir, long, 'file.txt'), 'hello');
  symlinkSync('file.txt', join(dir, long, 'link'));
  for (const format of ['gnu', 'posix']) {
    const tar = execFileSync('tar', [`--format=${format}`, '-C', dir, '-cf', '-', '.']);
    const entries: TarEntry[] = [];
    let content: string | undefined;
    await readTar(new Blob([tar]).stream(), async (entry, read) => {
      entries.push(entry);
      if (entry.path.endsWith('file.txt')) content = new TextDecoder().decode(await read());
    });
    expect(content, format).toBe('hello');
    expect(entries.some((e) => e.path === `${long}/link` && e.type === 'symlink' && e.link === 'file.txt'), format).toBe(true);
  }
});

test('reads owners, including names and ids too big for the header field', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tar-'));
  writeFileSync(join(dir, 'file.txt'), 'x');
  for (const format of ['gnu', 'posix']) {
    for (const [owner, group, uid, gid] of [['app:1234', 'staff:5678', 1234, 5678], ['big:3000000', 'big:4000000', 3_000_000, 4_000_000]] as const) {
      const tar = execFileSync('tar', [`--format=${format}`, `--owner=${owner}`, `--group=${group}`, '-C', dir, '-cf', '-', 'file.txt']);
      const entries: TarEntry[] = [];
      await readTar(new Blob([tar]).stream(), (e) => { entries.push(e); });
      expect(entries[0], `${format} ${owner}`).toMatchObject({ path: 'file.txt', uid, gid, uname: owner.split(':')[0], gname: group.split(':')[0] });
    }
  }
});

test('fails on a truncated archive instead of showing a partial listing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tar-'));
  writeFileSync(join(dir, 'file.txt'), 'x'.repeat(5000));
  const tar = execFileSync('tar', ['--format=posix', '-C', dir, '-cf', '-', '.']);
  // Cut in the middle of the PAX extended header of the first entry.
  const cut = new Blob([tar.subarray(0, 600)]).stream();
  await expect(readTar(cut, () => {})).rejects.toThrow('Truncated layer');
});

const entry = (path: string, type: TarEntry['type'] = 'file', size = 0): TarEntry =>
  ({ path, type, size, mode: 0o644, mtime: 0, uid: 0, gid: 0, uname: '', gname: '', link: '' });

test('tracks owners, updating directories that are repeated with another owner', () => {
  const owned = (path: string, type: TarEntry['type'], uid: number, gid = uid): TarEntry => ({ ...entry(path, type), mode: 0o755, uid, gid, uname: uid ? '' : 'root' });
  const tree = createTree();
  applyLayer(tree, [owned('srv', 'dir', 0), owned('srv/app', 'file', 0)], 0);
  const changes = applyLayer(tree, [owned('srv', 'dir', 1000), owned('srv/app', 'file', 1000, 2000), owned('srv/new', 'file', 1000)], 1);
  expect(findNode(tree, 'srv')).toMatchObject({ uid: 1000, gid: 1000, uname: '', layer: 1 });
  expect(findNode(tree, 'srv/app')).toMatchObject({ uid: 1000, gid: 2000, layer: 1 });
  expect(changes.map((c) => [c.path, c.change, c.owner?.uid])).toEqual([['srv/app', 'modified', 1000], ['srv/new', 'added', 1000]]);
  expect(changes[0].owner).toEqual({ uid: 1000, gid: 2000, uname: '', gname: '' });
});

test('merges layers and applies whiteouts', () => {
  const tree = createTree();
  applyLayer(tree, [entry('etc', 'dir'), entry('etc/a', 'file', 3), entry('etc/b', 'file', 4), entry('opt/x/y', 'file', 1)], 0);
  const changes = applyLayer(tree, [entry('etc/.wh.a'), entry('etc/b', 'file', 10), entry('opt/.wh..wh..opq'), entry('opt/new', 'file', 2)], 1);
  computeSizes(tree);
  expect(findNode(tree, 'etc/a')).toBeNull();
  expect(findNode(tree, 'etc/b')!.layer).toBe(1);
  expect(findNode(tree, 'etc')!.layer).toBe(1);
  expect(findNode(tree, 'opt/x')).toBeNull();
  expect(tree.size).toBe(12);
  expect(changes.map((c) => c.change).sort()).toEqual(['added', 'deleted', 'deleted', 'modified']);
  expect(formatMode('file', 0o4755)).toBe('-rwsr-xr-x');
});

test('maps history to layers', () => {
  const layer = (size: number) => ({ mediaType: 'application/vnd.oci.image.layer.v1.tar+gzip', digest: `sha256:${size}`, size });
  const steps = buildSteps({ layers: [layer(1), layer(2)] }, { history: [
    { created_by: '/bin/sh -c #(nop) ADD file:abc in / ' },
    { created_by: '/bin/sh -c #(nop)  CMD ["bash"]', empty_layer: true },
    { created_by: 'RUN /bin/sh -c apt-get update # buildkit' },
  ] });
  expect(steps.map((s) => [s.op, s.layer?.index ?? null])).toEqual([['ADD', 0], ['CMD', null], ['RUN', 1]]);
  expect(cleanCommand('RUN |1 A=b /bin/sh -c make').args).toBe('make');
});

test('gateway rejects unsafe targets', async () => {
  expect(() => checkUrl('http://example.com')).toThrow();
  expect(() => checkUrl('https://127.0.0.1/v2/')).toThrow();
  expect(() => checkUrl('https://localhost:5000/v2/')).toThrow();
  expect(() => checkUrl('https://example.com:22/')).toThrow();
  expect(isPublicAddress('169.254.169.254', 4)).toBe(false);
  expect(isPublicAddress('::ffff:10.0.0.1', 6)).toBe(false);
  expect(isPublicAddress('8.8.8.8', 4)).toBe(true);
  const params = (o: Record<string, string>) => new URLSearchParams(o);
  expect(() => buildTarget(params({ kind: 'blobs', registry: 'ghcr.io', repo: 'a/../b', ref: 'x' }))).toThrow();
  expect(buildTarget(params({ kind: 'manifests', registry: 'code.europa.eu:4567', repo: 'a/b', ref: '1.0' })).url)
    .toBe('https://code.europa.eu:4567/v2/a/b/manifests/1.0');
  const res = await GET(new Request('http://x/api/registry?kind=tags', { headers: { 'sec-fetch-site': 'cross-site' } }));
  expect(res.status).toBe(403);
});

// loadImage talks to the gateway through fetch; answer it from a table.
function gateway(table: Record<string, unknown>) {
  // What loadImage kept from another table is not this registry's answer.
  forgetImages();
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const ref = new URL(url, 'http://x').searchParams.get('ref')!;
    if (!(ref in table)) return new Response(JSON.stringify({ error: 'Image, tag or blob not found' }), { status: 404 });
    return Response.json(table[ref], { headers: { 'docker-content-digest': `sha256:of-${ref}` } });
  }));
}
afterEach(() => vi.unstubAllGlobals());

const layer = { mediaType: 'application/vnd.oci.image.layer.v1.tar+gzip', digest: 'sha256:l0', size: 5 };
const imageManifest = { config: { mediaType: 'c', digest: 'sha256:cfg', size: 1 }, layers: [layer] };
const platformOf = (os: string, architecture: string, variant?: string) => ({ os, architecture, ...(variant ? { variant } : {}) });
const index = {
  manifests: [
    { mediaType: 'm', digest: 'sha256:attest', size: 1, platform: platformOf('unknown', 'unknown') },
    { mediaType: 'm', digest: 'sha256:arm', size: 1, platform: platformOf('linux', 'arm64', 'v8') },
    { mediaType: 'm', digest: 'sha256:amd', size: 1, platform: platformOf('linux', 'amd64') },
  ],
};

test('loadImage picks linux/amd64 from a multi-arch index and ignores attestations', async () => {
  gateway({ latest: index, 'sha256:amd': imageManifest, 'sha256:arm': imageManifest, 'sha256:cfg': { os: 'linux', history: [] } });
  const loaded = await loadImage(parseRef('ghcr.io/o/app')!, null);
  expect(loaded.platform!.digest).toBe('sha256:amd');
  expect(loaded.platforms.map((p) => p.digest)).toEqual(['sha256:arm', 'sha256:amd']);
  expect(loaded.digest).toBe('sha256:of-sha256:amd');
  expect(loaded.steps.map((s) => s.op)).toEqual(['LAYER']);
});

test('loadImage honours the requested platform', async () => {
  gateway({ latest: index, 'sha256:arm': imageManifest, 'sha256:cfg': { history: [] } });
  const loaded = await loadImage(parseRef('ghcr.io/o/app')!, 'linux/arm64/v8');
  expect(loaded.platform!.digest).toBe('sha256:arm');
});

test('loadImage handles single-platform manifests and rejects unusable ones', async () => {
  gateway({ latest: imageManifest, 'sha256:cfg': { history: [] } });
  const single = await loadImage(parseRef('ghcr.io/o/app')!, null);
  expect(single.platform).toBeNull();
  expect(single.layers).toHaveLength(1);

  gateway({ latest: { manifests: [index.manifests[0]] } });
  await expect(loadImage(parseRef('ghcr.io/o/app')!, null)).rejects.toThrow('No runnable platform in this image');

  gateway({ latest: { schemaVersion: 1 } });
  await expect(loadImage(parseRef('ghcr.io/o/app')!, null)).rejects.toThrow('Unsupported manifest format');

  gateway({});
  await expect(loadImage(parseRef('ghcr.io/o/app')!, null)).rejects.toThrow('Image, tag or blob not found');
});
