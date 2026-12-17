import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { snapshot } from '../src/lib/compare';
import { mergeLayers } from '../src/lib/fs';
import { compareImages, diffImages, fileHints, followLinks, summarise } from '../src/lib/imagediff';
import type { ImageSide } from '../src/lib/imagediff';
import { contentHash, indexLayerStream } from '../src/lib/indexer';
import type { IndexResult } from '../src/lib/protocol';

type File = string | { content: string; mode?: number; time?: number } | { link: string };

// A layer made by the system tar and read by the reader the worker uses.
async function layer(files: Record<string, File>): Promise<IndexResult> {
  const root = mkdtempSync(join(tmpdir(), 'imagediff-'));
  for (const [path, file] of Object.entries(files)) {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    if (typeof file === 'object' && 'link' in file) {
      symlinkSync(file.link, target);
      continue;
    }
    const { content, mode, time } = typeof file === 'string' ? { content: file, mode: undefined, time: undefined } : file;
    writeFileSync(target, content);
    chmodSync(target, mode ?? 0o644);
    utimesSync(target, time ?? 1_700_000_000, time ?? 1_700_000_000);
  }
  const tar = execFileSync('tar', ['--format=posix', '-C', root, '-cf', '-', '.'], { maxBuffer: 1 << 28 });
  return indexLayerStream(new Blob([tar]).stream());
}

const side = (layers: IndexResult[], digests: string[]): ImageSide => ({ files: snapshot(mergeLayers(layers).tree), digestOf: (i) => digests[i] });
const NONE = new Set<string>();
const EXEC = 0o755;

const BASE = { 'usr/bin/tool': { content: 'base tool', mode: EXEC }, 'etc/hosts': '127.0.0.1 localhost\n', 'usr/lib/libx.so.1': 'ELF' };

describe('the indexer hashes what may be compared', () => {
  it('sets a hash on configuration, scripts and small executables only', async () => {
    const result = await layer({
      'etc/app/app.conf': 'a=1\n',
      'usr/local/bin/run.sh': { content: '#!/bin/sh\n', mode: EXEC },
      'app/launcher': { content: 'x', mode: EXEC },
      'app/readme.txt': 'hello\n',
      'usr/lib/libx.so.1': { content: 'ELF', mode: EXEC },
      'etc/passwd': 'root:x:0:0::/root:/bin/sh\n',
    });
    const hashed = result.entries.filter((e) => e.hash).map((e) => e.path).sort();
    expect(hashed).toEqual(['app/launcher', 'etc/app/app.conf', 'usr/local/bin/run.sh']);
    const conf = result.entries.find((e) => e.path === 'etc/app/app.conf')!;
    expect(conf.hash).toMatch(/^[0-9a-f]{24}$/);
    expect(conf.hash).toBe(await contentHash(new TextEncoder().encode('a=1\n')));
    // The files still serve their other readers.
    expect(result.passwd).toContain('root:x:0:0');
  });

  it('gives the same hash to the same content and another to other content', async () => {
    const a = await layer({ 'etc/app/app.conf': 'one\n' });
    const b = await layer({ 'etc/app/app.conf': 'one\n' });
    const c = await layer({ 'etc/app/app.conf': 'two\n' });
    const hash = (r: IndexResult) => r.entries.find((e) => e.path === 'etc/app/app.conf')!.hash;
    expect(hash(a)).toBe(hash(b));
    expect(hash(a)).not.toBe(hash(c));
  });
});

describe('diffImages', () => {
  it('finds the entrypoint that changed with the same size, the file moved and the new variable', async () => {
    const a = side([await layer(BASE), await layer({
      'usr/local/bin/docker-entrypoint.sh': { content: '#!/bin/sh\nexec "$MYSQL_PASSWORD"\n', mode: EXEC },
      'etc/app/app.conf': 'port=80\n',
      'etc/app/old.conf': 'gone=1\n',
    })], ['base', 'a1']);
    const b = side([await layer(BASE), await layer({
      'usr/local/bin/docker-entrypoint.sh': { content: '#!/bin/sh\nexec "$MYSQL_PASSWORD_FILE"\n', mode: EXEC },
      'etc/app/app.conf': 'port=81\n',
      'etc/app/new.conf': 'fresh=1\n',
    })], ['base', 'b1']);
    const { files, other, unverified } = diffImages(a, b, NONE);
    expect(files.map((f) => [f.path, f.status, f.category, f.aspects.join(',')])).toEqual([
      ['usr/local/bin/docker-entrypoint.sh', 'modified', 'entrypoint', 'content'],
      ['etc/app/app.conf', 'modified', 'config', 'content'],
      ['etc/app/new.conf', 'added', 'config', ''],
      ['etc/app/old.conf', 'deleted', 'config', ''],
    ]);
    // Same size on both sides of the script: only the hash tells.
    expect(files[0].before!.size).toBe(files[0].after!.size - '_FILE'.length);
    expect(other.total).toBe(0);
    expect(unverified).toBe(0);
    expect(summarise(files)).toEqual({ byCategory: { entrypoint: 1, script: 0, config: 3 }, byStatus: { added: 1, deleted: 1, modified: 2 } });
  });

  it('skips what a shared layer holds, and a rewrite with the same content', async () => {
    const shared = await layer({ 'etc/app/shared.conf': 'same\n' });
    const a = side([shared, await layer({ 'etc/app/rebuilt.conf': { content: 'same\n', time: 1_600_000_000 } })], ['s', 'a1']);
    const b = side([shared, await layer({ 'etc/app/rebuilt.conf': { content: 'same\n', time: 1_700_500_000 } })], ['s', 'b1']);
    expect(diffImages(a, b, NONE).files).toEqual([]);
  });

  it('reports a file that lost its executable bit, and nothing else about it', async () => {
    const a = side([await layer({ 'usr/local/bin/start.sh': { content: '#!/bin/sh\n', mode: EXEC } })], ['a']);
    const b = side([await layer({ 'usr/local/bin/start.sh': { content: '#!/bin/sh\n', mode: 0o644 } })], ['b']);
    const { files } = diffImages(a, b, NONE);
    expect(files.map((f) => [f.path, f.aspects])).toEqual([['usr/local/bin/start.sh', ['mode']]]);
  });

  it('counts the rest apart and lists all of it', async () => {
    const a = side([await layer({ ...BASE, 'app/readme.txt': 'one\n', 'usr/lib/libx.so.1': 'ELF1' })], ['a']);
    const b = side([await layer({ ...BASE, 'app/readme.txt': 'two!\n', 'usr/lib/libx.so.1': 'ELF22', 'app/data.bin': 'new' })], ['b']);
    const { files, other } = diffImages(a, b, NONE);
    expect(files).toEqual([]);
    expect(other.total).toBe(3);
    expect(other.items.map((f) => f.path)).toEqual(['app/data.bin', 'app/readme.txt', 'usr/lib/libx.so.1']);
  });

  it('follows the link to the entrypoint and reports a link that points elsewhere', async () => {
    const a = side([await layer({
      'entrypoint.sh': { link: 'usr/local/bin/docker-entrypoint.sh' },
      'usr/local/bin/docker-entrypoint.sh': { content: '#!/bin/sh\nold\n', mode: EXEC },
      'usr/local/bin/other': { content: 'x', mode: EXEC },
    })], ['a']);
    const b = side([await layer({
      'entrypoint.sh': { link: 'usr/local/bin/other' },
      'usr/local/bin/docker-entrypoint.sh': { content: '#!/bin/sh\nold\n', mode: EXEC },
      'usr/local/bin/other': { content: 'x', mode: EXEC },
    })], ['b']);
    const { files } = diffImages(a, b, new Set(['entrypoint.sh']));
    expect(files.map((f) => [f.path, f.category, f.aspects])).toEqual([['entrypoint.sh', 'entrypoint', ['target']]]);
    const followed = followLinks(new Set(['entrypoint.sh']), [a.files, b.files]);
    expect([...followed].sort()).toEqual(['entrypoint.sh', 'usr/local/bin/docker-entrypoint.sh', 'usr/local/bin/other']);
  });

  it('uses the paths the images start to find an entrypoint with an ordinary name', async () => {
    const a = side([await layer({ 'opt/svc/serve': { content: '#!/bin/sh\nexec a\n', mode: EXEC }, 'opt/svc/notes': 'a\n' })], ['a']);
    const b = side([await layer({ 'opt/svc/serve': { content: '#!/bin/sh\nexec b\n', mode: EXEC }, 'opt/svc/notes': 'bb\n' })], ['b']);
    expect(diffImages(a, b, NONE).files).toEqual([]);
    const { files } = diffImages(a, b, new Set(['opt/svc/serve', 'opt/svc/notes']));
    expect(files.map((f) => [f.path, f.category])).toEqual([['opt/svc/notes', 'entrypoint'], ['opt/svc/serve', 'entrypoint']]);
  });

  it('says so when a file that matters cannot be told apart', async () => {
    // Referenced by the entrypoint, not executable, no telling name: not hashed.
    const a = side([await layer({ 'opt/svc/data': 'aaaa\n' })], ['a']);
    const b = side([await layer({ 'opt/svc/data': 'bbbb\n' })], ['b']);
    const { files, unverified } = diffImages(a, b, new Set(['opt/svc/data']));
    expect(files).toEqual([]);
    expect(unverified).toBe(1);
  });

  it('treats a directory that became a file as the file added and what was inside deleted', async () => {
    const a = side([await layer({ 'etc/app/app.conf/inner': 'x\n' })], ['a']);
    const b = side([await layer({ 'etc/app/app.conf': 'y\n' })], ['b']);
    const { files } = diffImages(a, b, NONE);
    expect(files.map((f) => [f.path, f.status])).toEqual([['etc/app/app.conf', 'added'], ['etc/app/app.conf/inner', 'deleted']]);
  });
});

describe('compareImages and fileHints', () => {
  it('starts from the two configs and says what to look at first', async () => {
    const a = {
      layers: [await layer(BASE), await layer({
        'opt/svc/serve': { content: '#!/bin/sh\nexec "$DB_PASSWORD"\n', mode: EXEC },
        'usr/local/bin/helper': { content: '#!/bin/sh\n', mode: EXEC },
        'usr/local/bin/migrate.sh': { content: '#!/bin/sh\necho 1\n', mode: EXEC },
        'etc/app/app.conf': 'a=1\n',
      })],
      digests: ['base', 'a1'],
      config: { Entrypoint: ['/opt/svc/serve'] },
    };
    const b = {
      layers: [await layer(BASE), await layer({
        'opt/svc/serve': { content: '#!/bin/sh\nexec "$DB_PASSWORD_FILE"\n', mode: EXEC },
        'usr/local/bin/helper': { content: '#!/bin/sh\n', mode: 0o644 },
        'usr/local/bin/migrate.sh': { content: '#!/bin/sh\necho 2\n', mode: EXEC },
        'etc/app/app.conf': 'a=2\n',
        'etc/app/extra.conf': 'x=1\n',
      })],
      digests: ['base', 'b1'],
      config: { Entrypoint: ['/opt/svc/serve'] },
    };
    const { diff, accounts } = compareImages(a, b);
    expect(accounts).toHaveLength(2);
    expect(diff.files.map((f) => [f.path, f.category])).toEqual([
      ['opt/svc/serve', 'entrypoint'],
      ['usr/local/bin/helper', 'script'],
      ['usr/local/bin/migrate.sh', 'script'],
      ['etc/app/app.conf', 'config'],
      ['etc/app/extra.conf', 'config'],
    ]);
    const hints = fileHints(diff.files).map((h) => [h.severity, h.title]);
    // The hints about one file say which, so the page can open its diff.
    expect(fileHints(diff.files).filter((h) => h.path).map((h) => [h.title, h.path])).toEqual([
      ['/opt/svc/serve changed', 'opt/svc/serve'],
      ['/usr/local/bin/helper is no longer executable', 'usr/local/bin/helper'],
    ]);
    expect(hints).toEqual([
      ['warning', '/opt/svc/serve changed'],
      ['warning', '/usr/local/bin/helper is no longer executable'],
      ['info', '1 script differs'],
      ['info', '2 configuration files differ'],
    ]);
  });

  it('warns about a script that was removed and says nothing about a config that was', async () => {
    const a = side([await layer({ 'usr/local/bin/healthcheck.sh': { content: '#!/bin/sh\n', mode: EXEC }, 'etc/app/old.conf': 'x=1\n' })], ['a']);
    const b = side([await layer({ 'usr/bin/tool': { content: 'x', mode: EXEC } })], ['b']);
    const hints = fileHints(diffImages(a, b, NONE).files).map((h) => [h.severity, h.title]);
    expect(hints).toEqual([['warning', '/usr/local/bin/healthcheck.sh was removed'], ['info', '1 configuration file differs']]);
    expect(fileHints(diffImages(a, b, NONE).files)[0].path).toBe('usr/local/bin/healthcheck.sh');
  });

  it('has no hints when nothing differs', () => {
    expect(fileHints([])).toEqual([]);
  });
});
