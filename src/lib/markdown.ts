// The tag comparison as Markdown, to paste in a pull request, an issue or a
// ticket. Pure and framework-free.
//
// Everything that comes from the image (names, values, paths) is untrusted text
// that ends up in somebody else's renderer, so it is written as inline code, or
// escaped where it has to be plain text, and a line of it never starts a block of
// its own. The values of variables that look like credentials are left out:
// a comparison is meant to be shared, and the page shows them only to the person
// who opened it.
import { diffText, hunkHeader } from './diff';
import { looksSecret } from './env';
import { describeFile } from './imagediff';
import type { ImageFiles } from './imagediff';
import type { PackageChange, PackageDiff } from './pkgdiff';
import { formatSize } from './image';
import { CATEGORY_LABEL } from './relevance';
import type { ConfigChange, EnvDiff, Hint } from './tagdiff';
import { envRows } from './tagdiff';

export interface MarkdownSide {
  ref: string;
  digest: string | null;
  platform: string;
  created: string | undefined;
  // The compressed size of the layers.
  size: number;
  layers: number;
}

export interface MarkdownInput {
  sides: readonly [MarkdownSide, MarkdownSide];
  hints: readonly Hint[];
  config: readonly ConfigChange[];
  env: EnvDiff;
  // Variables with the same value on both sides.
  sameEnv: number;
  // null while the layers are not read yet.
  files: ImageFiles | null;
  packages: PackageDiff | null;
  // Where the comparison can be opened again, when it is known.
  url?: string;
}

// The most rows a table lists: a long list is a file, not something to paste.
export const MAX_ROWS = 100;
const HIDDEN = '(hidden)';

// ---------------------------------------------------------------------------
// Writing text safely

const oneLine = (text: string): string => text.replace(/\r\n|[\r\n\u2028\u2029]/g, ' ');

// Plain text: what Markdown would read as markup is escaped, and a mention is
// broken so that pasting it into GitHub does not notify anybody.
export const plain = (text: string): string => oneLine(text).replace(/[\\`*_[\]<>~#&!]/g, '\\$&').replace(/@/g, '@\u200b');

// Inline code that holds any text: the fence is one backtick longer than the
// longest run inside, and a value that touches a backtick gets a space on each side.
export function code(text: string): string {
  const value = oneLine(text);
  if (value.trim() === '') return value === '' ? '' : '` `';
  let longest = 0;
  for (const run of value.match(/`+/g) ?? []) longest = Math.max(longest, run.length);
  const fence = '`'.repeat(longest + 1);
  const pad = value.startsWith('`') || value.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${value}${pad}${fence}`;
}

// A fence for a block of code, longer than any run of backticks inside.
const blockFence = (text: string): string => {
  let longest = 2;
  for (const run of text.match(/`+/g) ?? []) longest = Math.max(longest, run.length);
  return '`'.repeat(longest + 1);
};

// In a table a cell is one line, and a pipe ends it, in code too.
const cell = (text: string): string => oneLine(text).replace(/\|/g, '\\|');

function table(head: readonly string[], rows: readonly (readonly string[])[]): string[] {
  return [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((row) => `| ${row.map(cell).join(' | ')} |`)];
}

const section = (title: string, ...body: (string[] | string)[]): string[] => ['', `## ${title}`, '', ...body.flat()];

const more = (shown: number, total: number): string[] =>
  total > shown ? ['', `_${(total - shown).toLocaleString('en-US')} more are not listed._`] : [];

const count = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------------------
// Values

// The value of a variable, without the credential: the name decides, as in the page.
const valueOf = (name: string, value: string | null, secret: boolean): string => {
  if (value === null) return '_not set_';
  if (value === '') return '_(empty)_';
  return secret || looksSecret(name, value) ? `_${HIDDEN}_` : code(value);
};

const setting = (value: string | null): string => (value === null ? '_not set_' : value === '' ? '_(empty)_' : code(value));

// The hint diffs of the environment hold `NAME=value` lines.
function maskLines(text: string): string {
  return text
    .split('\n')
    .map((line) => {
      const eq = line.indexOf('=');
      return eq > 0 && looksSecret(line.slice(0, eq), line.slice(eq + 1)) ? `${line.slice(0, eq)}=${HIDDEN}` : line;
    })
    .join('\n');
}

// A diff as a block of code, hunks with their headers when there are several.
function diffBlock(before: string, after: string): string[] {
  const diff = diffText(before, after, 3);
  if (!diff.hunks.length) return [];
  const lines: string[] = [];
  for (const hunk of diff.hunks) {
    if (diff.hunks.length > 1) lines.push(hunkHeader(hunk));
    for (const line of hunk.lines) lines.push(`${line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '}${oneLine(line.text)}`);
  }
  const fence = blockFence(lines.join('\n'));
  return [`${fence}diff`, ...lines, fence];
}

const indent = (lines: readonly string[]): string[] => lines.map((line) => (line ? `  ${line}` : line));

// ---------------------------------------------------------------------------
// The sections

// A date as it should read anywhere: the UTC time, no locale.
export function isoDate(created: string | undefined): string {
  const date = created ? new Date(created) : null;
  return date && date.getFullYear() >= 1980 && !Number.isNaN(date.getTime()) ? `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC` : '-';
}

function overview(sides: readonly [MarkdownSide, MarkdownSide]): string[] {
  const [a, b] = sides;
  const row = (label: string, x: string, y: string): string[] => [label, x, y];
  return table(['', code(a.ref), code(b.ref)], [
    row('Digest', a.digest ? code(a.digest.slice(7, 19)) : '-', b.digest ? code(b.digest.slice(7, 19)) : '-'),
    row('Platform', code(a.platform), code(b.platform)),
    row('Created', isoDate(a.created), isoDate(b.created)),
    row('Compressed size', formatSize(a.size), formatSize(b.size)),
    row('Layers', String(a.layers), String(b.layers)),
  ]);
}

function hints(list: readonly Hint[]): string[] {
  if (!list.length) return ['Nothing stands out in how the image starts, in its environment or in its scripts.'];
  const out: string[] = [];
  for (const hint of list) {
    out.push(`- **${hint.severity === 'warning' ? 'Check' : 'Note'}:** ${plain(hint.title)}`);
    if (hint.detail) out.push(...indent(['', plain(hint.detail)]));
    if (hint.diff) {
      const mask = hint.section === 'env' ? maskLines : (text: string) => text;
      const block = diffBlock(mask(hint.diff.before), mask(hint.diff.after));
      if (block.length) out.push(...indent(['', ...block]));
    }
    out.push('');
  }
  out.pop();
  return out;
}

function config(changes: readonly ConfigChange[]): string[] {
  const rows = changes.filter((c) => !c.minor);
  if (!rows.length) return ['Nothing about how the image starts differs.'];
  const minor = changes.length - rows.length;
  return [
    ...table(['', 'Before', 'After'], rows.map((c) => [plain(c.label), setting(c.before), setting(c.after)])),
    ...(minor ? ['', `_${count(minor, 'label')} that change with every build left out._`] : []),
  ];
}

function environment(env: EnvDiff, same: number): string[] {
  const rows = envRows(env);
  const out: string[] = [];
  if (!rows.length) out.push(same ? 'No variable differs.' : 'Neither image sets a variable.');
  else {
    const label = { added: 'Added', deleted: 'Removed', modified: 'Changed' } as const;
    out.push(...table(['Variable', 'Change', 'Before', 'After'], rows.slice(0, MAX_ROWS).map((r) => [code(r.name), label[r.status], valueOf(r.name, r.before, r.secret), valueOf(r.name, r.after, r.secret)])));
    out.push(...more(Math.min(rows.length, MAX_ROWS), rows.length));
    if (rows.some((r) => r.secret)) out.push('', `_The values of variables that look like credentials are shown as ${HIDDEN}._`);
  }
  if (same) out.push('', `${count(same, 'variable')} ${same === 1 ? 'is' : 'are'} the same in both images.`);
  return out;
}

const PACKAGE_STATUS: Record<PackageChange['status'], string> = {
  added: 'Added', removed: 'Removed', upgraded: 'Upgraded', downgraded: 'Downgraded', changed: 'Changed',
};

function versions(list: readonly string[]): string {
  return list.length ? list.map(code).join(', ') : '-';
}

function packages(diff: PackageDiff | null): string[] {
  if (!diff) return ['_Not compared: the layers were not all read when this was copied._'];
  if (!diff.changes.length) return [`The ${count(diff.total[1], 'package')} installed ${diff.total[1] === 1 ? 'is' : 'are'} the same in both images.`];
  const tally = new Map<PackageChange['status'], number>();
  for (const c of diff.changes) tally.set(c.status, (tally.get(c.status) ?? 0) + 1);
  const summary = (Object.keys(PACKAGE_STATUS) as PackageChange['status'][]).filter((s) => tally.get(s)).map((s) => `${tally.get(s)} ${PACKAGE_STATUS[s].toLowerCase()}`);
  return [
    `${summary.join(', ')}. ${count(diff.same, 'package')} did not change (${diff.total[0].toLocaleString('en-US')} before, ${diff.total[1].toLocaleString('en-US')} after).`,
    '',
    ...table(['Package', 'Type', 'Change', 'Before', 'After'], diff.changes.slice(0, MAX_ROWS).map((c) => [
      code(c.arch ? `${c.name}:${c.arch}` : c.name), c.kind, PACKAGE_STATUS[c.status], versions(c.before), versions(c.after),
    ])),
    ...more(Math.min(diff.changes.length, MAX_ROWS), diff.changes.length),
  ];
}

function files(compared: ImageFiles | null): string[] {
  if (!compared) return ['_Not compared: the layers were not all read when this was copied._'];
  const { diff } = compared;
  const out: string[] = [];
  if (!diff.files.length) out.push('No script or configuration file differs.');
  else {
    const label = { added: 'Added', deleted: 'Removed', modified: 'Changed' } as const;
    out.push(...table(['Path', 'Kind', 'Change', 'What changed'], diff.files.slice(0, MAX_ROWS).map((f) => [
      code(`/${f.path}`), f.category ? CATEGORY_LABEL[f.category] : '-', label[f.status], plain(describeFile(f)),
    ])));
    out.push(...more(Math.min(diff.files.length, MAX_ROWS), diff.files.length));
  }
  if (diff.unverified > 0) out.push('', `${count(diff.unverified, 'file')} that ${diff.unverified === 1 ? 'matters has' : 'matter have'} the same size on both sides and could not be told apart, because they were not read for their content.`);
  if (diff.other.total > 0) out.push('', `${count(diff.other.total, 'other file')} ${diff.other.total === 1 ? 'differs' : 'differ'} (libraries, binaries, package data and the like) and ${diff.other.total === 1 ? 'is' : 'are'} not listed.`);
  return out;
}

// A link that cannot end early: spaces and parentheses are written out.
const linkTarget = (url: string): string => url.replace(/[\s()<>]/g, (c) => encodeURIComponent(c));

export function comparisonMarkdown(input: MarkdownInput): string {
  const [a, b] = input.sides;
  const lines: string[] = [
    `# Comparison of ${code(a.ref)} and ${code(b.ref)}`,
    '',
    ...overview(input.sides),
    ...(input.url && /^https?:\/\//i.test(input.url) ? ['', `[Open this comparison in cargopeek](${linkTarget(input.url)})`] : []),
    ...section('What to check before you move to the new tag', hints(input.hints)),
    ...section('How the image starts', config(input.config)),
    ...section('Environment', environment(input.env, input.sameEnv)),
    ...section('Packages', packages(input.packages)),
    ...section('Scripts and configuration', files(input.files)),
    '',
    '_Made with cargopeek, in the browser, from the public registry._',
  ];
  return `${lines.join('\n')}\n`;
}
