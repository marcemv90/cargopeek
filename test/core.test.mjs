import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseRef, formatRef } from '../public/js/ref.js';
import { readTar } from '../public/js/tar.js';
import { createTree, applyLayer, computeSizes, findNode, formatMode } from '../public/js/fs.js';
import { buildSteps, cleanCommand } from '../public/js/image.js';
import { buildTarget, checkUrl, isPublicAddress, GET } from '../api/registry.js';

test('parses image references', () => {
  assert.deepEqual(parseRef('nginx'), { registry: 'registry-1.docker.io', repo: 'library/nginx', tag: 'latest', digest: null });
  const ref = parseRef('code.europa.eu:4567/edelivery/docker/domibus-mysql8:5.2.1-JEE10');
  assert.equal(ref.registry, 'code.europa.eu:4567');
  assert.equal(ref.repo, 'edelivery/docker/domibus-mysql8');
  assert.equal(ref.tag, '5.2.1-JEE10');
  assert.equal(formatRef(ref), 'code.europa.eu:4567/edelivery/docker/domibus-mysql8:5.2.1-JEE10');
});

test('reads GNU and PAX tar archives, including long names', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tar-'));
  const long = 'd'.repeat(120);
  mkdirSync(join(dir, long));
  writeFileSync(join(dir, long, 'file.txt'), 'hello');
  symlinkSync('file.txt', join(dir, long, 'link'));
  for (const format of ['gnu', 'posix']) {
    const tar = execFileSync('tar', [`--format=${format}`, '-C', dir, '-cf', '-', '.']);
    const entries = [];
    let content;
    await readTar(new Blob([tar]).stream(), async (entry, read) => {
      entries.push(entry);
      if (entry.path.endsWith('file.txt')) content = new TextDecoder().decode(await read());
    });
    assert.equal(content, 'hello', format);
    assert.ok(entries.some((e) => e.path === `${long}/link` && e.type === 'symlink' && e.link === 'file.txt'), format);
  }
});

const entry = (path, type = 'file', size = 0) => ({ path, type, size, mode: 0o644, mtime: 0, link: '' });

test('merges layers and applies whiteouts', () => {
  const tree = createTree();
  applyLayer(tree, [entry('etc', 'dir'), entry('etc/a', 'file', 3), entry('etc/b', 'file', 4), entry('opt/x/y', 'file', 1)], 0);
  const changes = applyLayer(tree, [entry('etc/.wh.a'), entry('etc/b', 'file', 10), entry('opt/.wh..wh..opq'), entry('opt/new', 'file', 2)], 1);
  computeSizes(tree);
  assert.equal(findNode(tree, 'etc/a'), null);
  assert.equal(findNode(tree, 'etc/b').layer, 1);
  assert.equal(findNode(tree, 'etc').layer, 1);
  assert.equal(findNode(tree, 'opt/x'), null);
  assert.equal(tree.size, 12);
  assert.deepEqual(changes.map((c) => c.change).sort(), ['added', 'deleted', 'deleted', 'modified']);
  assert.equal(formatMode('file', 0o4755), '-rwsr-xr-x');
});

test('maps history to layers', () => {
  const steps = buildSteps({ layers: [{ size: 1 }, { size: 2 }] }, { history: [
    { created_by: '/bin/sh -c #(nop) ADD file:abc in / ' },
    { created_by: '/bin/sh -c #(nop)  CMD ["bash"]', empty_layer: true },
    { created_by: 'RUN /bin/sh -c apt-get update # buildkit' },
  ] });
  assert.deepEqual(steps.map((s) => [s.op, s.layer?.index ?? null]), [['ADD', 0], ['CMD', null], ['RUN', 1]]);
  assert.equal(cleanCommand('RUN |1 A=b /bin/sh -c make').args, 'make');
});

test('gateway rejects unsafe targets', async () => {
  assert.throws(() => checkUrl('http://example.com'));
  assert.throws(() => checkUrl('https://127.0.0.1/v2/'));
  assert.throws(() => checkUrl('https://localhost:5000/v2/'));
  assert.throws(() => checkUrl('https://example.com:22/'));
  assert.equal(isPublicAddress('169.254.169.254', 4), false);
  assert.equal(isPublicAddress('::ffff:10.0.0.1', 6), false);
  assert.equal(isPublicAddress('8.8.8.8', 4), true);
  const params = (o) => new URLSearchParams(o);
  assert.throws(() => buildTarget(params({ kind: 'blobs', registry: 'ghcr.io', repo: 'a/../b', ref: 'x' })));
  assert.equal(buildTarget(params({ kind: 'manifests', registry: 'code.europa.eu:4567', repo: 'a/b', ref: '1.0' })).url,
    'https://code.europa.eu:4567/v2/a/b/manifests/1.0');
  const res = await GET(new Request('http://x/api/registry?kind=tags', { headers: { 'sec-fetch-site': 'cross-site' } }));
  assert.equal(res.status, 403);
});
