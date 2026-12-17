import { expect, test } from 'vitest';
import { NO_ACCOUNTS, ownerLabel, parseAccounts } from '../src/lib/accounts';
import { accountsOf } from '../src/lib/fs';
import { LayerStore } from '../src/lib/layer-store';
import type { FetchIndex, LayerState } from '../src/lib/layer-store';
import { summarizeLayer } from '../src/lib/summary';
import { classifyTag, commonVariants, filterTags, sortTags } from '../src/lib/tags';
import type { IndexResult } from '../src/lib/protocol';
import type { TarEntry } from '../src/lib/tar';
import { estimateSpeed, formatDuration } from '../src/lib/throughput';

const entry = (path: string, type: TarEntry['type'] = 'file', size = 0): TarEntry =>
  ({ path, type, size, mode: 0o644, mtime: 0, uid: 0, gid: 0, uname: '', gname: '', link: '' });
const indexOf = (entries: TarEntry[], passwd: string | null = null, group: string | null = null): IndexResult => ({ entries, passwd, group, osRelease: null, packages: [], secrets: [] });

test('summarizes what a layer writes', () => {
  const s = summarizeLayer([
    entry('usr', 'dir'), entry('usr/lib/a.so', 'file', 5000), entry('usr/lib/b.so', 'file', 3000), entry('usr/bin/tool', 'file', 100),
    entry('etc/os-release', 'file', 50), entry('etc/localtime', 'symlink'), entry('top.txt', 'file', 7),
    entry('var/.wh.cache'), entry('opt/.wh..wh..opq'),
  ]);
  expect(s).toMatchObject({ files: 5, dirs: 1, links: 1, removed: 1, cleared: 1, bytes: 8157 });
  expect(s.topDirs[0]).toEqual({ path: 'usr/lib', bytes: 8000, files: 2 });
  expect(s.topDirs.map((d) => d.path)).toContain('/');
  expect(s.largest[0]).toEqual({ path: 'usr/lib/a.so', size: 5000 });
  expect(summarizeLayer([])).toMatchObject({ files: 0, bytes: 0, topDirs: [], largest: [] });
});

test('classifies tags', () => {
  expect(classifyTag('latest')).toMatchObject({ kind: 'alias', variant: '' });
  expect(classifyTag('stable-alpine-slim')).toMatchObject({ kind: 'alias', variant: 'alpine-slim' });
  expect(classifyTag('1.27.3-alpine-slim')).toEqual({ name: '1.27.3-alpine-slim', kind: 'version', version: [1, 27, 3], variant: 'alpine-slim' });
  expect(classifyTag('v2.0.1')).toMatchObject({ kind: 'version', version: [2, 0, 1], variant: '' });
  expect(classifyTag('5.2.1-JEE10')).toMatchObject({ version: [5, 2, 1], variant: 'JEE10' });
  expect(classifyTag(`sha256-${'a'.repeat(64)}.sig`).kind).toBe('hash');
  expect(classifyTag(`amd64-${'3f9c'.repeat(10)}`).kind).toBe('hash');
  expect(classifyTag('a'.repeat(40)).kind).toBe('hash');
  expect(classifyTag('1.0.sbom').kind).toBe('hash');
});

test('sorts newest versions first, rolling tags before their releases', () => {
  const names = ['1.9.1', '1.10.0', 'bookworm', '1.10', '1', 'latest', '1.10.0-alpine', 'stable', '2.0.0', '1.10.2'];
  const sorted = sortTags(names.map(classifyTag), 'newest').map((t) => t.name);
  expect(sorted).toEqual(['latest', 'bookworm', 'stable', '2.0.0', '1', '1.10', '1.10.2', '1.10.0', '1.10.0-alpine', '1.9.1']);
  expect(sortTags(['b10', 'b9', 'a'].map(classifyTag), 'az').map((t) => t.name)).toEqual(['a', 'b9', 'b10']);
  expect(sortTags(['b10', 'b9', 'a'].map(classifyTag), 'za').map((t) => t.name)).toEqual(['b10', 'b9', 'a']);
});

test('finds common variants and filters', () => {
  const tags = ['1.1', '1.1-alpine', '1.2-alpine', '1.3-alpine3.20', '1.3-alpine-slim', '1.4-slim', '1.5-slim', 'latest', 'x.sig']
    .map(classifyTag);
  expect(commonVariants(tags, 8, 3).map((v) => [v.name, v.count])).toEqual([['alpine', 4], ['slim', 3]]);
  const base = { text: '', variant: '', showHashes: false };
  expect(filterTags(tags, base).map((t) => t.name)).not.toContain('x.sig');
  expect(filterTags(tags, { ...base, showHashes: true }).map((t) => t.name)).toContain('x.sig');
  expect(filterTags(tags, { ...base, variant: 'alpine' })).toHaveLength(4);
  expect(filterTags(tags, { ...base, variant: 'plain' }).map((t) => t.name)).toEqual(['1.1', 'latest']);
  expect(filterTags(tags, { ...base, text: ' SLIM ' })).toHaveLength(3);
});

test('counts what a layer writes per owner', () => {
  const owned = (path: string, uid: number, gid: number, uname = ''): TarEntry => ({ ...entry(path), uid, gid, uname });
  const s = summarizeLayer([owned('a', 0, 0), owned('b', 1000, 1000), owned('c', 1000, 1000), owned('d', 1000, 0, 'app'), owned('.wh.gone', 5, 5)]);
  expect(s.owners.map((o) => [o.uid, o.gid, o.uname, o.count])).toEqual([[1000, 1000, '', 2], [0, 0, '', 1], [1000, 0, 'app', 1]]);
});

test('reads account names and falls back to numbers', () => {
  const accounts = parseAccounts('root:x:0:0:root:/root:/bin/bash\n# comment\nwww-data:x:33:33::/var/www:/usr/sbin/nologin\nalias:x:33:33::/:/bin/false\n', 'root:x:0:\nstaff:x:50:\n');
  const owner = { uid: 0, gid: 0, uname: '', gname: '' };
  expect(ownerLabel(owner, accounts)).toBe('root:root');
  expect(ownerLabel({ ...owner, uid: 33, gid: 50 }, accounts)).toBe('www-data:staff');
  expect(ownerLabel({ ...owner, uid: 1000, gid: 1000 }, accounts)).toBe('1000:1000');
  expect(ownerLabel({ uid: 7, gid: 7, uname: 'tarname', gname: '' }, accounts)).toBe('tarname:7');
  expect(ownerLabel({ ...owner, uid: 65532, gid: 65532 }, NO_ACCOUNTS)).toBe('65532:65532');
});

test('uses the latest account files of any layer', () => {
  const accounts = accountsOf([indexOf([], 'a:x:1:1\n', 'g:x:1:\n'), indexOf([]), indexOf([], 'b:x:1:1\n')]);
  expect(accounts.users.get(1)).toBe('b');
  expect(accounts.groups.get(1)).toBe('g');
  expect(accountsOf([indexOf([])])).toBe(NO_ACCOUNTS);
});

test('keeps architecture names whole as variants', () => {
  const tags = ['latest-amd64', 'v1-amd64', 'v2-amd64', 'v1-arm64', 'v2-arm64', 'v3-arm64', 'debug-nonroot-s390x'].map(classifyTag);
  expect(commonVariants(tags, 8, 2).map((v) => [v.name, v.count])).toEqual([['amd64', 3], ['arm64', 3]]);
  expect(filterTags(tags, { text: '', variant: 's390x', showHashes: false }).map((t) => t.name)).toEqual(['debug-nonroot-s390x']);
});

test('estimates speed over a recent window', () => {
  expect(estimateSpeed([])).toBeNull();
  expect(estimateSpeed([{ t: 0, bytes: 0 }, { t: 100, bytes: 1000 }])).toBeNull();
  expect(estimateSpeed([{ t: 0, bytes: 0 }, { t: 1000, bytes: 2_000_000 }])).toBe(2_000_000);
  // Old samples outside the window do not drag the estimate down.
  expect(estimateSpeed([{ t: 0, bytes: 0 }, { t: 10_000, bytes: 100 }, { t: 12_000, bytes: 4_100 }], 4000)).toBe(2000);
  expect(formatDuration(0.2)).toBe('less than a second');
  expect(formatDuration(42)).toBe('42 s');
  expect(formatDuration(125)).toBe('2 min 5 s');
});

// A fetch that finishes only when told to, so ordering can be observed.
function controlled() {
  const calls: number[] = [];
  const done = new Map<number, { resolve: (e: IndexResult) => void; reject: (e: Error) => void }>();
  const fetchIndex: FetchIndex = (index, onProgress, signal) => new Promise((resolve, reject) => {
    calls.push(index);
    onProgress(10);
    done.set(index, { resolve, reject });
    signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
  });
  return { calls, done, fetchIndex };
}
const statuses = (s: readonly LayerState[]) => s.map((x) => x.status);
const flush = () => new Promise((r) => setTimeout(r, 0));

test('layer store runs three at a time and lets a single layer jump the queue', async () => {
  const { calls, done, fetchIndex } = controlled();
  const store = new LayerStore(6, fetchIndex);
  store.loadAll();
  expect(calls).toEqual([0, 1, 2]);
  expect(statuses(store.getSnapshot())).toEqual(['loading', 'loading', 'loading', 'queued', 'queued', 'queued']);
  store.load(5);
  expect(calls).toEqual([0, 1, 2]);
  done.get(0)!.resolve(indexOf([entry('a')]));
  await flush();
  expect(calls).toEqual([0, 1, 2, 5]);
  expect(store.getSnapshot()[0]).toEqual({ status: 'ready', entries: [entry('a')], passwd: null, group: null, osRelease: null, packages: [], secrets: [] });
  store.dispose();
});

test('layer store reports progress, errors, and retries only failed layers', async () => {
  const { calls, done, fetchIndex } = controlled();
  const store = new LayerStore(2, fetchIndex);
  let notified = 0;
  store.subscribe(() => notified++);
  store.loadAll();
  expect(store.getSnapshot()[0]).toEqual({ status: 'loading', received: 10 });
  done.get(0)!.reject(new Error('boom'));
  done.get(1)!.resolve(indexOf([]));
  await flush();
  expect(store.getSnapshot()[0]).toEqual({ status: 'error', message: 'boom' });
  expect(statuses(store.getSnapshot())).toEqual(['error', 'ready']);
  expect(notified).toBeGreaterThan(3);
  store.loadAll();
  expect(calls).toEqual([0, 1, 0]);
  store.load(1);
  expect(calls).toEqual([0, 1, 0]);
  store.dispose();
});

test('disposing aborts in-flight work and stops notifying', async () => {
  const { fetchIndex } = controlled();
  const store = new LayerStore(2, fetchIndex);
  let notified = 0;
  store.subscribe(() => notified++);
  store.loadAll();
  const before = notified;
  store.dispose();
  await flush();
  expect(notified).toBe(before);
  expect(statuses(store.getSnapshot())).toEqual(['loading', 'loading']);
  store.loadAll();
  expect(notified).toBe(before);
});

test('formats durations the registry stores in nanoseconds', async () => {
  const { formatNanoseconds } = await import('../src/lib/image');
  expect(formatNanoseconds(500e6)).toBe('500ms');
  expect(formatNanoseconds(30e9)).toBe('30s');
  expect(formatNanoseconds(90e9)).toBe('1m30s');
  expect(formatNanoseconds(300e9)).toBe('5m');
  expect(formatNanoseconds(5400e9)).toBe('1h30m');
});

test('describes a healthcheck as a command and its timing', async () => {
  const { describeHealthcheck } = await import('../src/lib/image');
  expect(describeHealthcheck(undefined)).toBeNull();
  expect(describeHealthcheck({})).toBeNull();
  expect(describeHealthcheck({ Test: ['NONE'] })).toEqual({ command: 'Disabled', timing: '' });
  expect(describeHealthcheck({ Test: ['CMD-SHELL', 'curl -f http://localhost/ || exit 1'], Interval: 30e9, Timeout: 3e9, Retries: 3 }))
    .toEqual({ command: 'curl -f http://localhost/ || exit 1', timing: 'every 30s, timeout 3s, 3 retries' });
  expect(describeHealthcheck({ Test: ['CMD', 'pg_isready', '-U', 'app'], StartPeriod: 5e9, Retries: 1 }))
    .toEqual({ command: 'pg_isready -U app', timing: 'start period 5s, 1 retry' });
});

test('says how much the size of an image changed', async () => {
  const { sizeChange } = await import('../src/lib/image');
  expect(sizeChange(1_500_000, 1_500_000)).toMatchObject({ text: 'Same size', tone: 'neutral' });
  expect(sizeChange(100_000_000, 130_000_000)).toEqual({ text: '+30 MB', detail: '100 MB to 130 MB (+30%), compressed', tone: 'attention' });
  expect(sizeChange(100_000_000, 104_000_000)).toMatchObject({ text: '+4.0 MB', tone: 'neutral' });
  expect(sizeChange(100_000_000, 60_000_000)).toEqual({ text: '-40 MB', detail: '100 MB to 60 MB (-40%), compressed', tone: 'success' });
  // An empty first image has no percentage to give.
  expect(sizeChange(0, 5000)).toMatchObject({ text: '+5.0 kB', detail: '0 B to 5.0 kB, compressed' });
});

test('names a saved copy of a file from its path, safely', async () => {
  const { downloadName } = await import('../src/lib/contents');
  expect(downloadName('etc/nginx/nginx.conf')).toBe('nginx.conf');
  expect(downloadName('opt/app/.env')).toBe('env');
  expect(downloadName('opt/my app/run it.sh')).toBe('run_it.sh');
  expect(downloadName('a/../../etc/passwd')).toBe('passwd');
  expect(downloadName('x/<script>alert(1)</script>.js')).toBe('script_.js');
  expect(downloadName('')).toBe('file.txt');
  expect(downloadName('///')).toBe('file.txt');
});
