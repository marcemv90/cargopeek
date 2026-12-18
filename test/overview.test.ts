import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { Overview } from '../src/components/Overview';
import { applyLayer, computeSizes, createTree } from '../src/lib/fs';
import type { DirNode } from '../src/lib/fs';
import type { Finding } from '../src/lib/findings';
import type { ImageConfig, Step } from '../src/lib/image';
import type { PackageList } from '../src/lib/inventory';
import { ageInDays, buildTools, countFiles, isMovingTag, observe, packageCaches, pipedDownloads, runsAsRoot, startLines } from '../src/lib/overview';
import type { ObservationInput } from '../src/lib/overview';
import type { TarEntry } from '../src/lib/tar';
import { TAB_IDS } from '../src/lib/viewurl';

const entry = (path: string, size = 10, type: TarEntry['type'] = 'file'): TarEntry =>
  ({ path, type, size, mode: 0o644, mtime: 1000, uid: 0, gid: 0, uname: '', gname: '', link: '' });
const treeOf = (...entries: TarEntry[]): DirNode => {
  const tree = createTree();
  applyLayer(tree, entries, 0);
  computeSizes(tree);
  return tree;
};
const step = (number: number, op: string, args: string): Step => ({ number, op, args, layer: null });

// A quiet image: a user, a healthcheck, a version tag, built yesterday. Each test spoils one thing.
const now = new Date('2026-06-01T12:00:00Z');
const quiet = (): ObservationInput => ({
  ref: { tag: '1.2.3', digest: null },
  config: { config: { User: 'app', Healthcheck: { Test: ['CMD', 'true'] } } } satisfies ImageConfig,
  steps: [],
  created: new Date('2026-05-31T12:00:00Z'),
  now,
  secrets: [],
  filesRead: true,
  packages: null,
  tree: null,
  findings: null,
});
const ids = (input: ObservationInput) => observe(input).map((o) => o.id);

const rated = (level: 'critical' | 'high' | 'medium' | 'low' | null, fixedIn: string | null = null): Finding => ({
  id: 'CVE-2024-0001', cve: 'CVE-2024-0001', ids: ['CVE-2024-0001'], title: 't',
  component: { kind: 'deb', name: 'x', version: '1', layer: 0 } as Finding['component'],
  fixedIn, rating: level ? { level, score: null, source: 'test' } : null, advisory: null, fix: null,
});

describe('facts', () => {
  test('knows who runs as root', () => {
    for (const user of [undefined, '', 'root', '0', '00', '0:0', 'root:wheel', ' root ']) expect(runsAsRoot(user), String(user)).toBe(true);
    for (const user of ['app', '1000', '1000:1000', 'nobody', '65532', 'rootless', '10']) expect(runsAsRoot(user), user).toBe(false);
  });

  test('a tag that moves is none, latest, and never a digest', () => {
    expect(isMovingTag({ tag: null, digest: null })).toBe(true);
    expect(isMovingTag({ tag: 'latest', digest: null })).toBe(true);
    expect(isMovingTag({ tag: '1.25', digest: null })).toBe(false);
    expect(isMovingTag({ tag: 'latest', digest: 'sha256:abc' })).toBe(false);
    expect(isMovingTag({ tag: null, digest: 'sha256:abc' })).toBe(false);
  });

  test('counts the age in whole days and ignores a date that says nothing', () => {
    expect(ageInDays(new Date('2026-05-31T12:00:00Z'), now)).toBe(1);
    expect(ageInDays(new Date('2025-06-01T12:00:00Z'), now)).toBe(365);
    // Reproducible builds write the epoch; nothing, or nonsense, is no date.
    expect(ageInDays(new Date(0), now)).toBeNull();
    expect(ageInDays(null, now)).toBeNull();
    expect(ageInDays(new Date('nonsense'), now)).toBeNull();
    // A clock that is behind the image does not make it negative.
    expect(ageInDays(new Date('2027-01-01T00:00:00Z'), now)).toBe(0);
  });

  test('finds a download piped into a shell, and only that', () => {
    const steps = [
      step(1, 'RUN', 'curl -fsSL https://example.com/install.sh | sh'),
      step(2, 'RUN', 'wget -qO- https://example.com/x | sudo -E bash'),
      step(3, 'RUN', 'curl -fsSL https://example.com/x -o x.tar.gz && tar xzf x.tar.gz'),
      step(4, 'RUN', 'curl https://example.com/list | grep shell'),
      step(5, 'RUN', 'echo "curl is not run | sh here"'),
      step(6, 'COPY', 'curl | sh'),
      step(7, 'RUN', 'curl -s https://example.com/s | bash -s -- --yes'),
      step(8, 'RUN', 'apt-get update; curl -fsSL https://example.com/x | zsh'),
    ];
    // Step 5 only says the words, and step 6 is not a RUN.
    expect(pipedDownloads(steps)).toEqual([1, 2, 7, 8]);
    expect(pipedDownloads([step(1, 'RUN', 'apt-get install -y curl && curl -sSf https://example.com/x | sh'), step(2, 'RUN', 'if [ -z "$X" ]; then wget -qO- https://example.com | sh; fi')])).toEqual([1, 2]);
  });

  test('lists the caches left in the filesystem, and only the big ones', () => {
    const tree = treeOf(
      entry('var/lib/apt/lists/a', 2 * 1024 * 1024),
      entry('var/cache/apk/b', 600 * 1024),
      entry('root/.cache/pip/c', 100 * 1024),
      entry('usr/share/d', 50 * 1024 * 1024),
    );
    expect(packageCaches(tree).map((c) => [c.path, c.size])).toEqual([['var/lib/apt/lists', 2 * 1024 * 1024], ['var/cache/apk', 600 * 1024]]);
    expect(packageCaches(null)).toEqual([]);
    expect(packageCaches(treeOf())).toEqual([]);
  });

  test('names the build tools of the system packages, not of the libraries', () => {
    const list = (...names: [string, string][]): PackageList => ({
      packages: names.map(([kind, name]) => ({ kind, name, version: '1', layer: 0, path: 'p' }) as PackageList['packages'][number]),
      os: null, notices: [],
    });
    expect(buildTools(list(['deb', 'gcc-12'], ['deb', 'make'], ['deb', 'libc6'], ['apk', 'build-base'], ['deb', 'gcc-12']))).toEqual(['build-base', 'gcc', 'make']);
    // An npm package named make is not a compiler.
    expect(buildTools(list(['npm', 'make'], ['pypi', 'cmake']))).toEqual([]);
    expect(buildTools(null)).toEqual([]);
  });

  test('counts files and directories apart', () => {
    expect(countFiles(treeOf(entry('a'), entry('d', 0, 'dir'), entry('d/b'), entry('d/e/c')))).toEqual({ files: 3, directories: 2 });
    expect(countFiles(null)).toBeNull();
  });

  test('writes the command words as they are typed', () => {
    expect(startLines({ Entrypoint: ['/entry.sh'], Cmd: ['serve', '--port', '80'] })).toEqual({ entrypoint: '/entry.sh', cmd: 'serve --port 80' });
    expect(startLines({ Entrypoint: null, Cmd: [] })).toEqual({ entrypoint: null, cmd: null });
    expect(startLines(undefined)).toEqual({ entrypoint: null, cmd: null });
  });
});

describe('observations', () => {
  test('a quiet image has none', () => {
    expect(observe(quiet())).toEqual([]);
  });

  test('says each thing it sees, and where to look', () => {
    const input: ObservationInput = {
      ...quiet(),
      ref: { tag: null, digest: null },
      config: { config: { ExposedPorts: { '22/tcp': {} } } },
      steps: [step(3, 'RUN', 'curl -fsSL https://example.com/i.sh | sh')],
      created: new Date('2024-01-01T00:00:00Z'),
      tree: treeOf(entry('var/lib/apt/lists/a', 2 * 1024 * 1024)),
    };
    const seen = observe(input);
    expect(seen.map((o) => [o.id, o.severity, o.tab])).toEqual([
      ['ssh', 'warning', 'config'],
      ['age', 'warning', 'layers'],
      ['root', 'warning', 'config'],
      ['downloads', 'info', 'layers'],
      ['caches', 'info', 'files'],
      ['healthcheck', 'info', 'config'],
      ['tag', 'info', 'layers'],
    ]);
    expect(seen.find((o) => o.id === 'downloads')!.detail).toContain('Step 3 pipes');
    expect(seen.find((o) => o.id === 'age')!.title).toBe('Built 2 years ago');
  });

  test('an image a few months old is a note, a year old is a warning', () => {
    const at = (iso: string) => observe({ ...quiet(), created: new Date(iso) }).find((o) => o.id === 'age');
    expect(at('2026-04-01T00:00:00Z')).toBeUndefined();
    expect(at('2025-12-01T00:00:00Z')).toMatchObject({ severity: 'info', title: 'Built 6 months ago' });
    expect(at('2025-06-01T12:00:00Z')).toMatchObject({ severity: 'warning', title: 'Built 1 year ago' });
    expect(at('1970-01-01T00:00:00Z')).toBeUndefined();
  });

  test('a healthcheck turned off counts as none', () => {
    const base = quiet();
    expect(ids({ ...base, config: { config: { User: 'app', Healthcheck: { Test: ['NONE'] } } } })).toEqual(['healthcheck']);
    expect(ids({ ...base, config: { config: { User: 'app', Healthcheck: null } } })).toEqual(['healthcheck']);
    expect(ids({ ...base, config: { config: { User: 'app', Healthcheck: { Test: ['CMD-SHELL', 'curl -f localhost'] } } } })).toEqual([]);
  });

  test('port 22 is noticed whichever way it is written', () => {
    for (const port of ['22', '22/tcp']) expect(ids({ ...quiet(), config: { config: { User: 'app', Healthcheck: { Test: ['CMD', 'x'] }, ExposedPorts: { [port]: {} } } } })).toEqual(['ssh']);
    expect(ids({ ...quiet(), config: { config: { User: 'app', Healthcheck: { Test: ['CMD', 'x'] }, ExposedPorts: { '2222/tcp': {}, '8022': {} } } } })).toEqual([]);
  });

  test('secrets: only the low ones are a note, and it says when the files are still to be read', () => {
    const base = quiet();
    expect(observe({ ...base, secrets: [{ severity: 'high' }, { severity: 'low' }] })[0]).toMatchObject({ id: 'secrets', severity: 'warning', title: '2 possible secrets in the image' });
    expect(observe({ ...base, secrets: [{ severity: 'low' }] })[0]).toMatchObject({ id: 'secrets', severity: 'info', title: '1 possible secret in the image' });
    const early = observe({ ...base, secrets: [{ severity: 'high' }], filesRead: false })[0];
    expect(early.title).toBe('1 possible secret in the image so far');
    expect(early.detail).toContain('still to be read');
  });

  test('vulnerabilities: the urgent ones are named, the rest counted', () => {
    const base = quiet();
    const urgent = observe({ ...base, findings: [rated('critical'), rated('high', '2'), rated('high'), rated('low')] })[0];
    expect(urgent).toMatchObject({ id: 'vulnerabilities', severity: 'warning', title: '1 critical and 2 high vulnerabilities' });
    expect(urgent.detail).toBe('4 known vulnerabilities in all. 1 of 4 has a known fix.');

    const mild = observe({ ...base, findings: [rated('low'), rated('medium', '3')] })[0];
    expect(mild).toMatchObject({ severity: 'info', title: '2 known vulnerabilities' });
    expect(mild.detail).toBe('None is rated critical or high. 1 of 2 has a known fix.');

    const unrated = observe({ ...base, findings: [rated(null), rated(null)] })[0];
    expect(unrated.detail).toBe('The advisories do not rate them. None has a known fix.');

    // A scan that found nothing, or has not finished, says nothing here: the card has the state.
    expect(ids({ ...base, findings: [] })).toEqual([]);
    expect(ids({ ...base, findings: null })).toEqual([]);
  });

  test('puts the warnings first, and in the same order each time', () => {
    const input: ObservationInput = {
      ...quiet(),
      ref: { tag: 'latest', digest: null },
      config: { config: { ExposedPorts: { '22': {} } } },
      secrets: [{ severity: 'critical' }],
      findings: [rated('high')],
    };
    expect(ids(input)).toEqual(['secrets', 'vulnerabilities', 'ssh', 'root', 'healthcheck', 'tag']);
  });
});

describe('the overview page', () => {
  const info = Object.fromEntries(TAB_IDS.map((id) => [id, { label: id[0].toUpperCase() + id.slice(1), icon: null }])) as Parameters<typeof Overview>[0]['info'];
  const draw = (config: ImageConfig, over: Partial<Parameters<typeof Overview>[0]> = {}) => renderToStaticMarkup(createElement(Overview, {
    image: { registry: 'registry.example', repo: 'app', tag: '1.0', digest: null },
    config, steps: [], owners: [], store: null, states: [], active: true, created: null,
    secrets: [], filesRead: true, packages: null, scan: { status: 'off' }, info, onOpen: () => {}, ...over,
  }));

  test('shows the cards, the things worth a look and how the image starts, for an image with no layers', () => {
    const html = draw({ config: { Entrypoint: ['/run.sh'], Cmd: ['--serve'], ExposedPorts: { '8080/tcp': {}, '80/tcp': {} }, Env: ['A=1', 'B=2'] } });
    for (const label of ['Size', 'Layers', 'Files', 'Packages', 'Vulnerabilities', 'Secrets', 'Environment', 'Config']) expect(html, label).toContain(label);
    expect(html).toContain('Worth a look');
    expect(html).toContain('Starts as root');
    expect(html).toContain('2 variables');
    expect(html).toContain('<code>/run.sh</code>');
    expect(html).toContain('<code>--serve</code>');
    // Ports in numeric order.
    expect(html.indexOf('<code>80/tcp</code>')).toBeLessThan(html.indexOf('<code>8080/tcp</code>'));
    // The scan is off on this server: the card says so and nothing is invented.
    expect(html).toContain('Turned off');
  });

  test('says nothing stands out when nothing does', () => {
    const html = draw({ config: { User: 'app', Healthcheck: { Test: ['CMD', 'true'] } } }, { image: { registry: 'registry.example', repo: 'app', tag: '1.0', digest: null } });
    expect(html).toContain('Nothing stands out');
    expect(html).not.toContain('to check');
  });

  test('keeps what the image says as text', () => {
    const evil = '<img src=x onerror=alert(1)>';
    const html = draw({ config: { User: evil, Entrypoint: [evil], Cmd: [evil], ExposedPorts: { [evil]: {} }, Healthcheck: { Test: ['CMD-SHELL', evil] } } });
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });
});
