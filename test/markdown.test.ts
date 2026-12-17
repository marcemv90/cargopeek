import { expect, test } from 'vitest';
import type { FileDelta, ImageFiles } from '../src/lib/imagediff';
import type { InstalledPackage } from '../src/lib/inventory';
import { code, comparisonMarkdown, isoDate, MAX_ROWS, plain } from '../src/lib/markdown';
import type { MarkdownInput, MarkdownSide } from '../src/lib/markdown';
import { comparePackages, packageHints } from '../src/lib/pkgdiff';
import { buildHints, diffConfig, diffEnv } from '../src/lib/tagdiff';
import type { Hint } from '../src/lib/tagdiff';

const side = (ref: string, extra: Partial<MarkdownSide> = {}): MarkdownSide =>
  ({ ref, digest: `sha256:${'ab12'.repeat(16)}`, platform: 'linux/amd64', created: '2024-05-01T12:30:45.123Z', size: 5 << 20, layers: 4, ...extra });

const pkg = (name: string, version: string, extra: Partial<InstalledPackage> = {}): InstalledPackage =>
  ({ kind: 'deb', name, version, arch: 'amd64', layer: 0, path: 'x', ...extra });

const file = (path: string, extra: Partial<FileDelta> = {}): FileDelta => ({
  path, status: 'modified', category: 'script',
  before: { type: 'file', size: 10, mode: 0o755, layer: 0 } as FileDelta['before'],
  after: { type: 'file', size: 14, mode: 0o755, layer: 1 } as FileDelta['after'],
  aspects: ['content'], ...extra,
});

const filesOf = (files: FileDelta[], extra: Partial<ImageFiles['diff']> = {}): ImageFiles =>
  ({ diff: { files, other: { total: 0, items: [] }, unverified: 0, ...extra }, accounts: [{} as never, {} as never], trees: [{} as never, {} as never] });

// The text of a document that is not inside a block of code or a code span.
const outsideCode = (md: string): string =>
  md.replace(/^\s*(`{3,})[^\n]*\n[\s\S]*?^\s*\1\s*$/gm, '').replace(/(?<!\\)(`+)(?:(?!\1)[^\n])+?\1/g, '');

// A value that looks like a credential, written in pieces so no line of the repo does.
const TOKEN = ['gh', 'p_', 'x'.repeat(36)].join('');

function input(extra: Partial<MarkdownInput> = {}): MarkdownInput {
  const config = diffConfig({ Entrypoint: ['/e.sh', 'mysqld'], User: 'root' }, { Entrypoint: ['/e.sh', 'mariadbd'], User: 'app' });
  const env = diffEnv(['A=1', 'KEEP=same', 'PATH=/usr/bin'], ['A=2', 'KEEP=same', 'PATH=/usr/bin:/opt/bin', 'NEW=x']);
  return {
    sides: [side('demo/db:1'), side('demo/db:2', { size: 6 << 20 })],
    hints: buildHints(config, env), config, env, sameEnv: 1, files: filesOf([file('entrypoint.sh', { category: 'entrypoint' })]),
    packages: comparePackages([pkg('libc6', '2.36-1')], [pkg('libc6', '2.37-1'), pkg('curl', '8.0')]), ...extra,
  };
}

test('writes every section of the comparison', () => {
  const md = comparisonMarkdown(input({ url: 'https://example.test/#/compare?from=a&to=b' }));
  expect(md.startsWith('# Comparison of `demo/db:1` and `demo/db:2`\n')).toBe(true);
  for (const heading of ['## What to check before you move to the new tag', '## How the image starts', '## Environment', '## Packages', '## Scripts and configuration']) {
    expect(md).toContain(`\n${heading}\n`);
  }
  // The overview: no locale, so the same text for everybody.
  expect(md).toContain('| Created | 2024-05-01 12:30 UTC | 2024-05-01 12:30 UTC |');
  expect(md).toContain('| Digest | `ab12ab12ab12` | `ab12ab12ab12` |');
  expect(md).toContain('| Compressed size | 5.2 MB | 6.3 MB |');
  expect(md).toContain('[Open this comparison in cargopeek](https://example.test/#/compare?from=a&to=b)');
  expect(md).toContain('| `A` | Changed | `1` | `2` |');
  expect(md).toContain('| `NEW` | Added | _not set_ | `x` |');
  expect(md).toContain('1 variable is the same in both images.');
  expect(md).toContain('| `libc6:amd64` | deb | Upgraded | `2.36-1` | `2.37-1` |');
  expect(md).toContain('| `curl:amd64` | deb | Added | - | `8.0` |');
  expect(md).toContain('| `/entrypoint.sh` | Entrypoint | Changed | content, +4 B |');
  expect(md.endsWith('\n')).toBe(true);
});

test('a hint is a line with its detail and its diff as a block of code', () => {
  const md = comparisonMarkdown(input());
  expect(md).toContain('- **Check:** The entrypoint changed\n');
  expect(md).toMatch(/\n {2}```diff\n[\s\S]*?\n {2}-.*mysqld[\s\S]*?\n {2}\+.*mariadbd[\s\S]*?\n {2}```\n/);
});

test('the value of a variable that looks like a credential is not written anywhere', () => {
  const env = diffEnv(['DB_PASSWORD=' + TOKEN, 'API_TOKEN=old' + TOKEN, 'GONE_SECRET=' + TOKEN], ['DB_PASSWORD=' + TOKEN + 'x', 'API_TOKEN_FILE=/run/secrets/t', 'NEW_SECRET=' + TOKEN]);
  const hints = buildHints([], env);
  // The hints of an added and a removed variable carry `NAME=value` lines.
  expect(hints.some((h) => h.diff?.before.includes(TOKEN) || h.diff?.after.includes(TOKEN))).toBe(true);
  const md = comparisonMarkdown(input({ env, hints, config: [], sameEnv: 0 }));
  expect(md).not.toContain(TOKEN);
  expect(md).toContain('| `DB_PASSWORD` | Changed | _(hidden)_ | _(hidden)_ |');
  expect(md).toContain('-GONE_SECRET=(hidden)');
  expect(md).toContain('+NEW_SECRET=(hidden)');
  // A pointer to a file holds no credential, and a plain value is kept.
  expect(md).toContain('`/run/secrets/t`');
  expect(md).toContain('The values of variables that look like credentials are shown as (hidden).');
});

test('values from the image cannot become markup, a mention or a link', () => {
  const evil = '<img src=x onerror=alert(1)>|`**[a](http://evil.test)**`\n# heading';
  const config = diffConfig({ User: 'root' }, { User: evil });
  const env = diffEnv([], [`WEIRD=${evil}`]);
  const hints: Hint[] = [
    ...buildHints(config, env),
    { severity: 'warning', section: 'files', title: `@octocat ${evil}`, detail: `see #12 ${evil}` },
  ];
  const md = comparisonMarkdown(input({
    config, env, hints, sameEnv: 0,
    sides: [side('demo/db:1'), side('demo/`x`:2')],
    packages: comparePackages([], [pkg('@scope/pkg', evil, { kind: 'npm', arch: undefined })]),
    files: filesOf([file(`etc/${evil}`, { aspects: ['target'], after: { type: 'symlink', size: 0, mode: 0o777, layer: 1, link: evil } as FileDelta['after'] })]),
  }));
  // Every line of the output starts as the document says it should: a heading, a
  // table row, a list item, a block of code, our own text, or nothing.
  const allowed = /^(#{1,2} |\| |- \*\*|\s{2}|```|_|\[Open|$)/;
  let inBlock = false;
  for (const line of md.split('\n')) {
    if (/^\s*```/.test(line)) inBlock = !inBlock;
    if (inBlock) continue;
    if (!allowed.test(line) && !/^[A-Z0-9]/.test(line)) throw new Error(`unexpected line: ${line}`);
  }
  // No raw HTML tag, no raw mention, and no link that the image wrote.
  const text = outsideCode(md);
  // Markup is written escaped, which a renderer shows as the text.
  expect(text).not.toMatch(/(?<!\\)</);
  expect(text).not.toMatch(/@octocat/);
  expect(text).not.toMatch(/(?<!\\)\]\(http/);
  expect(md).not.toContain('\n# heading');
  // The packages and the table cells stay one row each.
  for (const row of md.split('\n').filter((l) => l.startsWith('| `@scope/pkg'))) expect(row.replace(/\\\|/g, '').split('|').length).toBe(7);
});

test('code uses a fence longer than any run of backticks inside', () => {
  expect(code('a')).toBe('`a`');
  expect(code('a`b')).toBe('``a`b``');
  expect(code('a``b`c')).toBe('```a``b`c```');
  expect(code('`a')).toBe('`` `a ``');
  expect(code('a\nb')).toBe('`a b`');
  expect(code('')).toBe('');
  expect(code('  ')).toBe('` `');
});

test('plain text escapes what Markdown reads as markup and breaks a mention', () => {
  expect(plain('a*b_c`d[e]f<g>h|i~j#k&l!m')).toBe('a\\*b\\_c\\`d\\[e\\]f\\<g\\>h|i\\~j\\#k\\&l\\!m');
  expect(plain('line\nbreak')).toBe('line break');
  expect(plain('@user')).not.toContain('@user');
  expect(plain('@user').replace('\u200b', '')).toBe('@user');
});

test('a block of code outlives backticks in the text it holds', () => {
  const hints: Hint[] = [{ severity: 'info', section: 'config', title: 'x', diff: { before: '```\nfoo', after: '```\nbar' } }];
  const md = comparisonMarkdown(input({ hints }));
  expect(md).toContain('  ````diff\n');
  expect(md).toContain('  ````\n');
});

test('a long table is cut and says how much is left out', () => {
  const many = Array.from({ length: MAX_ROWS + 25 }, (_, i) => pkg(`p${String(i).padStart(3, '0')}`, '1'));
  const md = comparisonMarkdown(input({ packages: comparePackages([], many) }));
  expect(md.match(/^\| `p\d+:amd64` \|/gm)).toHaveLength(MAX_ROWS);
  expect(md).toContain('_25 more are not listed._');
  expect(md).toContain(`${MAX_ROWS + 25} added.`);
  const env = diffEnv([], Array.from({ length: MAX_ROWS + 3 }, (_, i) => `V${String(i).padStart(3, '0')}=1`));
  expect(comparisonMarkdown(input({ env, sameEnv: 0 }))).toContain('_3 more are not listed._');
});

test('what was not compared says so instead of staying silent', () => {
  const md = comparisonMarkdown(input({ files: null, packages: null }));
  expect(md.match(/_Not compared: the layers were not all read when this was copied\._/g)).toHaveLength(2);
});

test('says when nothing differs and counts what the files left out', () => {
  const md = comparisonMarkdown(input({
    hints: [], config: [], env: diffEnv(['A=1'], ['A=1']), sameEnv: 1,
    packages: comparePackages([pkg('a', '1')], [pkg('a', '1')]),
    files: filesOf([], { unverified: 2, other: { total: 30, items: [] } }),
  }));
  expect(md).toContain('Nothing stands out');
  expect(md).toContain('Nothing about how the image starts differs.');
  expect(md).toContain('No variable differs.');
  expect(md).toContain('The 1 package installed is the same in both images.');
  expect(md).toContain('No script or configuration file differs.');
  expect(md).toContain('2 files that matter have the same size on both sides');
  expect(md).toContain('30 other files differ');
});

test('package hints keep their diff in the text', () => {
  const diff = comparePackages([pkg('bash', '5.2-2')], [pkg('bash', '5.2-1')]);
  const md = comparisonMarkdown(input({ hints: packageHints(diff, null, null), packages: diff }));
  expect(md).toContain('| `bash:amd64` | deb | Downgraded | `5.2-2` | `5.2-1` |');
  expect(md).toMatch(/- \*\*Check:\*\* .*older/i);
});

test('dates are the same for everybody', () => {
  expect(isoDate('2024-05-01T12:30:45Z')).toBe('2024-05-01 12:30 UTC');
  expect(isoDate('1970-01-01T00:00:00Z')).toBe('-');
  expect(isoDate('nope')).toBe('-');
  expect(isoDate(undefined)).toBe('-');
});
