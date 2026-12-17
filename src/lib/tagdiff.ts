// What changed between two images of the same repository (two tags) in what
// the config alone says: how the container starts, as whom, with which ports,
// volumes and environment. No layer is read. These are the changes that break a
// deployment without a word in the release notes: a variable that became the
// path of a file, an entrypoint that changed, a user that is not root any more.
import { looksSecret, listDelta } from './env';
import type { ContainerConfig } from './image';

// The words of the Compare tab: a thing is added, deleted or modified.
export type DiffStatus = 'added' | 'deleted' | 'modified';

export interface ConfigChange {
  // Stable id of the field, for keys and for the hints.
  key: 'entrypoint' | 'cmd' | 'user' | 'workdir' | 'port' | 'volume' | 'healthcheck' | 'stopsignal' | 'shell' | 'onbuild' | 'label';
  label: string;
  status: DiffStatus;
  // How the value is written, null when it is not set on that side.
  before: string | null;
  after: string | null;
  // A label that changes with every build (date, revision): shown, but not counted.
  minor?: boolean;
}

const status = (before: string | null, after: string | null): DiffStatus | null =>
  before === after ? null : before === null ? 'added' : after === null ? 'deleted' : 'modified';

const json = (value: unknown): string | null => {
  if (value === undefined || value === null) return null;
  if (Array.isArray(value) && !value.length) return null;
  if (typeof value === 'object' && !Array.isArray(value) && !Object.keys(value).length) return null;
  return JSON.stringify(value);
};

// The healthcheck with its keys in a fixed order, so the same check written in
// another order is not a change.
const healthcheck = (value: ContainerConfig['Healthcheck']): string | null => {
  if (!value) return null;
  const { Test, Interval, Timeout, StartPeriod, StartInterval, Retries } = value;
  return json({ Test, Interval, Timeout, StartPeriod, StartInterval, Retries });
};

// Labels that every build sets to something new.
const VOLATILE_LABEL = /^(org\.opencontainers\.image\.(created|revision|version|ref\.name|source|url|documentation|licenses|authors|vendor|title|description|base\.digest)|org\.label-schema\.(build-date|vcs-ref|vcs-url|version|schema-version|name|description|vendor|url)|build[-_.]date|vcs[-_.](ref|url)|git[-_.](commit|sha|ref)|revision|version|commit|release)$/i;

const keys = (record: Record<string, unknown> | null | undefined): string[] => Object.keys(record ?? {}).sort();

function each<T>(a: readonly T[], b: readonly T[], out: (value: T, before: boolean, after: boolean) => void): void {
  const left = new Set(a);
  const right = new Set(b);
  for (const value of new Set([...a, ...b])) out(value, left.has(value), right.has(value));
}

export function diffConfig(before: ContainerConfig | undefined, after: ContainerConfig | undefined): ConfigChange[] {
  const a = before ?? {};
  const b = after ?? {};
  const out: ConfigChange[] = [];
  const field = (key: ConfigChange['key'], label: string, x: string | null, y: string | null) => {
    const s = status(x, y);
    if (s) out.push({ key, label, status: s, before: x, after: y });
  };

  field('entrypoint', 'Entrypoint', json(a.Entrypoint), json(b.Entrypoint));
  field('cmd', 'Command', json(a.Cmd), json(b.Cmd));
  field('user', 'User', a.User || null, b.User || null);
  // An unset working directory is the root.
  field('workdir', 'Working directory', a.WorkingDir && a.WorkingDir !== '/' ? a.WorkingDir : null, b.WorkingDir && b.WorkingDir !== '/' ? b.WorkingDir : null);
  field('healthcheck', 'Healthcheck', healthcheck(a.Healthcheck), healthcheck(b.Healthcheck));
  field('stopsignal', 'Stop signal', a.StopSignal || null, b.StopSignal || null);
  field('shell', 'Shell', json(a.Shell), json(b.Shell));
  field('onbuild', 'ONBUILD', json(a.OnBuild), json(b.OnBuild));

  each(keys(a.ExposedPorts), keys(b.ExposedPorts), (port, was, is) => {
    if (was !== is) out.push({ key: 'port', label: 'Exposed port', status: is ? 'added' : 'deleted', before: was ? port : null, after: is ? port : null });
  });
  each(keys(a.Volumes), keys(b.Volumes), (volume, was, is) => {
    if (was !== is) out.push({ key: 'volume', label: 'Volume', status: is ? 'added' : 'deleted', before: was ? volume : null, after: is ? volume : null });
  });
  const labelsA = a.Labels ?? {};
  const labelsB = b.Labels ?? {};
  each(keys(labelsA), keys(labelsB), (name) => {
    const s = status(labelsA[name] ?? null, labelsB[name] ?? null);
    if (s) out.push({ key: 'label', label: `Label ${name}`, status: s, before: labelsA[name] ?? null, after: labelsB[name] ?? null, minor: VOLATILE_LABEL.test(name) });
  });
  return out;
}

export interface EnvChange {
  name: string;
  status: DiffStatus;
  before: string | null;
  after: string | null;
  // The name suggests a credential.
  secret: boolean;
  // For a list such as PATH, what entries came and went.
  list: { added: string[]; removed: string[] } | null;
}

export interface EnvRename {
  from: string;
  to: string;
  // `file`: one is the other with `_FILE`, the value moved into a file.
  // `value`: the same value under a new name. `name`: names that share most of their words.
  reason: 'file' | 'value' | 'name';
  // Which way, for `file`: true when the new name is the one that ends in `_FILE`.
  towardsFile: boolean;
}

export interface EnvDiff {
  changes: EnvChange[];
  renames: EnvRename[];
}

const split = (entry: string): [string, string] => {
  const eq = entry.indexOf('=');
  return eq < 0 ? [entry, ''] : [entry.slice(0, eq), entry.slice(eq + 1)];
};

// `MYSQL_PASSWORD_FILE` is `MYSQL_PASSWORD` that reads the value from a file, a
// convention of many official images.
const FILE_SUFFIX = /(__?FILE|_FILE_PATH)$/;
const withoutFile = (name: string): string | null => (FILE_SUFFIX.test(name) ? name.replace(FILE_SUFFIX, '') : null);

const words = (name: string): Set<string> => new Set(name.toUpperCase().split(/[_.-]+/).filter(Boolean));

function similarity(a: string, b: string): { shared: number; ratio: number } {
  const x = words(a);
  const y = words(b);
  let shared = 0;
  for (const word of x) if (y.has(word)) shared++;
  return { shared, ratio: shared / (x.size + y.size - shared || 1) };
}

// Pairs a variable that went away with one that appeared and is most likely the
// same setting under another name. Each name takes part in one pair at most, and
// the surest signs go first.
export function findRenames(removed: ReadonlyMap<string, string>, added: ReadonlyMap<string, string>): EnvRename[] {
  const renames: EnvRename[] = [];
  const left = new Set(removed.keys());
  const right = new Set(added.keys());
  const take = (from: string, to: string, reason: EnvRename['reason'], towardsFile: boolean) => {
    left.delete(from);
    right.delete(to);
    renames.push({ from, to, reason, towardsFile });
  };

  for (const from of [...left]) {
    for (const to of [...right]) {
      if (!left.has(from) || !right.has(to)) continue;
      if (withoutFile(to) === from) take(from, to, 'file', true);
      else if (withoutFile(from) === to) take(from, to, 'file', false);
    }
  }
  const uniqueValue = (map: ReadonlyMap<string, string>, value: string) => [...map.values()].filter((v) => v === value).length === 1;
  for (const from of [...left]) {
    const value = removed.get(from)!;
    if (value.length < 3) continue;
    for (const to of [...right]) {
      if (!left.has(from) || !right.has(to) || added.get(to) !== value) continue;
      // A value such as "true" or "8080" is shared by unrelated settings, so it
      // needs a word in common, or to be long and the only one like it.
      if (similarity(from, to).shared > 0 || (value.length >= 8 && uniqueValue(removed, value) && uniqueValue(added, value))) take(from, to, 'value', false);
    }
  }
  for (const from of [...left]) {
    let best: { to: string; ratio: number } | null = null;
    for (const to of right) {
      const { shared, ratio } = similarity(from, to);
      if (shared >= 2 && ratio >= 0.6 && (!best || ratio > best.ratio)) best = { to, ratio };
    }
    if (best) take(from, best.to, 'name', false);
  }
  return renames;
}

export function diffEnv(before: readonly string[] | null | undefined, after: readonly string[] | null | undefined): EnvDiff {
  const a = new Map((before ?? []).map(split));
  const b = new Map((after ?? []).map(split));
  const changes: EnvChange[] = [];
  for (const name of [...new Set([...a.keys(), ...b.keys()])].sort()) {
    const x = a.get(name) ?? null;
    const y = b.get(name) ?? null;
    const s = status(x, y);
    if (!s) continue;
    changes.push({ name, status: s, before: x, after: y, secret: looksSecret(name, y ?? x ?? ''), list: x !== null && y !== null ? listDelta(x, y) : null });
  }
  const gone = new Map(changes.filter((c) => c.status === 'deleted').map((c) => [c.name, c.before!]));
  const came = new Map(changes.filter((c) => c.status === 'added').map((c) => [c.name, c.after!]));
  return { changes, renames: findRenames(gone, came) };
}

// Two short texts to draw as a line diff under a hint.
export interface HintDiff {
  before: string;
  after: string;
}

export interface Hint {
  severity: 'warning' | 'info';
  title: string;
  detail?: string;
  section: 'config' | 'env' | 'files';
  // What changed, as a diff.
  diff?: HintDiff;
  // The file the hint is about (no leading slash), so the page can open its diff.
  path?: string;
}

const parse = (value: string): unknown => {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
};

// A config value the way a Dockerfile says it, one line for the instruction and
// one for each argument of a list, so a diff points at the argument that changed.
// Nothing for a value that is not set.
export function instructionText(key: ConfigChange['key'], value: string | null): string {
  if (value === null) return '';
  const name = { entrypoint: 'ENTRYPOINT', cmd: 'CMD', user: 'USER', workdir: 'WORKDIR', healthcheck: 'HEALTHCHECK', stopsignal: 'STOPSIGNAL', port: 'EXPOSE', volume: 'VOLUME', shell: 'SHELL', onbuild: 'ONBUILD', label: 'LABEL' }[key];
  const parsed = key === 'entrypoint' || key === 'cmd' || key === 'shell' || key === 'onbuild' ? parse(value) : undefined;
  if (Array.isArray(parsed)) return [name, ...parsed.map((item) => `  ${JSON.stringify(item)}`)].join('\n');
  if (key === 'healthcheck') {
    const object = parse(value);
    if (object && typeof object === 'object') return [name, ...JSON.stringify(object, null, 2).split('\n').map((line) => `  ${line}`)].join('\n');
  }
  return `${name} ${value}`;
}

const envLine = (name: string, value: string | null | undefined): string => (value === null || value === undefined ? '' : `${name}=${value}`);

const configDiff = (c: ConfigChange): HintDiff => ({ before: instructionText(c.key, c.before), after: instructionText(c.key, c.after) });

// The changes most likely to need an edit in a compose file or a manifest,
// said in plain words. The same changes are listed in full below them.
export function buildHints(config: readonly ConfigChange[], env: EnvDiff): Hint[] {
  const hints: Hint[] = [];
  const find = (key: ConfigChange['key']) => config.filter((c) => c.key === key);

  for (const c of find('entrypoint')) {
    hints.push({
      severity: 'warning', section: 'config', title: 'The entrypoint changed',
      detail: 'Anything that overrides or wraps it (compose `entrypoint`, Kubernetes `command`) may need an update.',
      diff: configDiff(c),
    });
  }
  for (const c of find('cmd')) {
    hints.push({
      severity: 'warning', section: 'config', title: 'The default command changed',
      detail: 'Arguments you pass (compose `command`, Kubernetes `args`) are given to the entrypoint, so check they still fit.',
      diff: configDiff(c),
    });
  }
  for (const c of find('user')) {
    hints.push({
      severity: 'warning', section: 'config', title: `The user changed to ${c.after ?? 'root'}`,
      detail: `It was ${c.before ?? 'root (not set)'}. Mounted volumes and files owned by the old user may not be readable or writable by the new one.`,
      diff: configDiff(c),
    });
  }
  for (const c of find('workdir')) {
    hints.push({ severity: 'info', section: 'config', title: 'The working directory changed', detail: 'Relative paths in the command are read from there.', diff: configDiff(c) });
  }
  for (const c of find('port')) {
    hints.push(c.status === 'deleted'
      ? { severity: 'warning', section: 'config', title: `Port ${c.before} is no longer exposed`, detail: 'Published ports still work, but whatever depended on the declaration (service meshes, some orchestrators) may not.', diff: configDiff(c) }
      : { severity: 'info', section: 'config', title: `Port ${c.after} is now exposed`, diff: configDiff(c) });
  }
  for (const c of find('volume')) {
    hints.push(c.status === 'deleted'
      ? { severity: 'warning', section: 'config', title: `${c.before} is no longer a volume`, detail: 'Data written there is not kept in an anonymous volume any more.', diff: configDiff(c) }
      : { severity: 'warning', section: 'config', title: `${c.after} is now a volume`, detail: 'Docker creates an anonymous volume for it when you do not mount one, so the data outlives the container.', diff: configDiff(c) });
  }
  for (const c of find('healthcheck')) {
    hints.push({
      severity: c.status === 'deleted' ? 'warning' : 'info', section: 'config',
      title: c.status === 'deleted' ? 'The healthcheck was removed' : c.status === 'added' ? 'A healthcheck was added' : 'The healthcheck changed',
      detail: c.status === 'added' ? 'The container now reports healthy or unhealthy, which an orchestrator may act on.' : undefined,
      diff: configDiff(c),
    });
  }
  for (const c of find('stopsignal')) {
    hints.push({ severity: 'info', section: 'config', title: 'The stop signal changed', diff: configDiff(c) });
  }

  const renamed = new Set(env.renames.flatMap((r) => [r.from, r.to]));
  const byName = new Map(env.changes.map((c) => [c.name, c]));
  for (const r of env.renames) {
    const diff = { before: envLine(r.from, byName.get(r.from)?.before), after: envLine(r.to, byName.get(r.to)?.after) };
    if (r.reason === 'file') {
      hints.push({
        severity: 'warning', section: 'env',
        title: r.towardsFile ? `${r.from} became ${r.to}` : `${r.from} became ${r.to}, the other way round`,
        detail: r.towardsFile
          ? `${r.to} holds the path of a file that contains the value, instead of the value. Mount a secret or a file there and set ${r.to} in your compose file or manifest.`
          : `${r.from} was the path of a file, and ${r.to} now takes the value itself.`,
        diff,
      });
    } else {
      hints.push({
        severity: 'warning', section: 'env', title: `${r.from} may have been renamed to ${r.to}`,
        detail: r.reason === 'value' ? 'Both have the same value.' : 'The names share most of their words.',
        diff,
      });
    }
  }
  for (const c of env.changes) {
    if (renamed.has(c.name)) continue;
    if (c.status === 'deleted') {
      hints.push({ severity: 'warning', section: 'env', title: `${c.name} is no longer set`, detail: 'If something reads it, set it yourself.', diff: { before: envLine(c.name, c.before), after: '' } });
    } else if (c.status === 'added') {
      const base = withoutFile(c.name);
      hints.push({
        severity: 'info', section: 'env', title: `${c.name} is now set`,
        detail: base !== null ? `It holds the path of a file that provides ${base}.` : undefined,
        diff: { before: '', after: envLine(c.name, c.after) },
      });
    }
  }
  return hints;
}

export interface EnvRow {
  key: string;
  name: string;
  // The new name, for a variable that most likely was renamed.
  renamedTo: string | null;
  status: DiffStatus | 'renamed';
  reason: EnvRename['reason'] | null;
  towardsFile: boolean;
  before: string | null;
  after: string | null;
  secret: boolean;
  list: EnvChange['list'];
}

// The rows to show: a renamed variable is one row, with both names, the others
// one each.
export function envRows(diff: EnvDiff): EnvRow[] {
  const byName = new Map(diff.changes.map((change) => [change.name, change]));
  const used = new Set<string>();
  const rows: EnvRow[] = [];
  for (const r of diff.renames) {
    const from = byName.get(r.from)!;
    const to = byName.get(r.to)!;
    used.add(r.from).add(r.to);
    rows.push({
      key: `${r.from}>${r.to}`, name: r.from, renamedTo: r.to, status: 'renamed', reason: r.reason, towardsFile: r.towardsFile,
      before: from.before, after: to.after, secret: from.secret || to.secret, list: null,
    });
  }
  for (const change of diff.changes) {
    if (used.has(change.name)) continue;
    rows.push({
      key: change.name, name: change.name, renamedTo: null, status: change.status, reason: null, towardsFile: false,
      before: change.before, after: change.after, secret: change.secret, list: change.list,
    });
  }
  return rows;
}
