import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test } from 'vitest';
import { indexLayerStream } from '../src/lib/indexer';

// A layer made by the system tar and read by the reader the worker uses.
async function index(files: Record<string, string | Buffer>) {
  const root = mkdtempSync(join(tmpdir(), 'secrets-'));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  const tar = execFileSync('tar', ['--format=posix', '-C', root, '-cf', '-', '.'], { maxBuffer: 1 << 28 });
  return indexLayerStream(new Blob([tar]).stream());
}

const body = (n: number) => 'aB3xK9mQ2zL7pR5tW8vC1nD4fG6hJ0sY'.repeat(Math.ceil(n / 32)).slice(0, n);
const PEM = ['-----BEGIN RSA ', 'PRIVATE KEY-----\n', body(64), '\n', body(64), '\n-----END RSA ', 'PRIVATE KEY-----\n'].join('');

test('a layer reports the secrets its files hold, and only a masked sample', async () => {
  const result = await index({
    'root/.ssh/id_rsa': PEM,
    'app/config/application.properties': 'server.port=8080\nspring.datasource.password=Sup3rS3cret\n',
    'app/.env': 'DEBUG=true\n',
    // A password hash is not a finding.
    'etc/shadow': 'root:$6$saltsalt$abcdefghijklmnopqrstuvwxyz0123456789:19000:0:99999:7:::\ndaemon:*:19000:0:99999:7:::\n',
    'etc/passwd': 'root:x:0:0:root:/root:/bin/bash\n',
    'home/app/.bash_history': 'ls\ncd /app\n',
    'app/node_modules/lib/.env': 'DB_PASSWORD=Sup3rS3cret\n',
    'usr/share/doc/app/example.conf': 'password=Sup3rS3cret\n',
    'app/readme.txt': 'nothing to see here\n',
    'app/logo.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0]),
  });
  const found = result.secrets.map((h) => [h.path, h.rule, h.line]).sort();
  expect(found).toEqual([
    ['app/.env', 'env-file', 0],
    ['app/config/application.properties', 'config-secret', 2],
    ['home/app/.bash_history', 'history-file', 0],
    ['root/.ssh/id_rsa', 'private-key', 1],
  ]);
  const text = JSON.stringify(result.secrets);
  expect(text).not.toContain('Sup3rS3cret');
  expect(text).not.toContain(body(64));
  // The files that were read for something else still serve it.
  expect(result.passwd).toContain('root:x:0:0');
});

test('the checks at the top of an entrypoint are not passwords', async () => {
  // What the entrypoints of database images start with: `:` runs nothing, the
  // expansion stops the script with its message when the variable is empty.
  const check = (name: string) => `: "\${${name}:?Need to set ${name} non-empty}"`;
  const result = await index({
    'usr/local/bin/entrypoint.sh': ['#!/usr/bin/env bash', 'set -e', check('MYSQL_USER'), check('MYSQL_PASSWORD'), check('MYSQL_ROOT_PASSWORD'), 'exec "$@"', ''].join('\n'),
    // A literal default is still a password in the image.
    'usr/local/bin/backup.sh': `#!/bin/sh\n${check('MYSQL_ROOT_PASSWORD')}\n: "\${DB_PASSWORD:=Sup3rS3cret}"\n`,
  });
  expect(result.secrets.map((h) => [h.path, h.rule, h.line, h.snippet])).toEqual([
    ['usr/local/bin/backup.sh', 'config-secret', 3, ': "${DB_PASSWORD:=****}"'],
  ]);
  expect(JSON.stringify(result.secrets)).not.toContain('Sup3rS3cret');
});

test('a large or binary file is not read, but its name still counts', async () => {
  const result = await index({
    'home/app/.ssh/id_ed25519': Buffer.alloc(300 << 10, 'a'),
    'app/data.conf': Buffer.concat([Buffer.from('DB_PASSWORD=Sup3rS3cret'), Buffer.from([0, 1, 2, 3])]),
    'app/clean.yml': 'name: app\nreplicas: 2\n',
  });
  expect(result.secrets.map((h) => [h.path, h.rule])).toEqual([['home/app/.ssh/id_ed25519', 'ssh-key-file']]);
});

test('a layer without secrets reports none', async () => {
  expect((await index({ 'app/main.py': 'print("hello")\n', 'etc/hostname': 'box\n' })).secrets).toEqual([]);
});
