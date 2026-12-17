// What changed between two images of the same repository (two tags) in what
// the config alone says: how the container starts, as whom, with which ports,
// volumes and environment. No layer is read. These are the changes that break a
// deployment without a word in the release notes: a variable that became the
// path of a file, an entrypoint that changed, a user that is not root any more.
import { inlineDiff } from './diff';
import type { InlineDiff } from './diff';
import { looksSecret } from './env';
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
}

export interface EnvDiff {
  changes: EnvChange[];
}

const split = (entry: string): [string, string] => {
  const eq = entry.indexOf('=');
  return eq < 0 ? [entry, ''] : [entry.slice(0, eq), entry.slice(eq + 1)];
};

export function diffEnv(before: readonly string[] | null | undefined, after: readonly string[] | null | undefined): EnvDiff {
  const a = new Map((before ?? []).map(split));
  const b = new Map((after ?? []).map(split));
  const changes: EnvChange[] = [];
  for (const name of [...new Set([...a.keys(), ...b.keys()])].sort()) {
    const x = a.get(name) ?? null;
    const y = b.get(name) ?? null;
    const s = status(x, y);
    if (!s) continue;
    changes.push({ name, status: s, before: x, after: y, secret: looksSecret(name, y ?? x ?? '') });
  }
  return { changes };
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
  section: 'config' | 'env' | 'files' | 'packages';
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

  for (const c of env.changes) {
    if (c.status === 'deleted') {
      hints.push({ severity: 'warning', section: 'env', title: `${c.name} is no longer set`, detail: 'If something reads it, set it yourself.', diff: { before: envLine(c.name, c.before), after: '' } });
    } else if (c.status === 'added') {
      hints.push({ severity: 'info', section: 'env', title: `${c.name} is now set`, diff: { before: '', after: envLine(c.name, c.after) } });
    }
  }
  return hints;
}

export interface EnvRow {
  key: string;
  name: string;
  status: DiffStatus;
  before: string | null;
  after: string | null;
  secret: boolean;
  // What changed inside the value, when both sides have one and they share
  // something: the parts to mark in each cell. null to show the values as they are.
  inline: InlineDiff | null;
}

const inlineOf = (before: string | null, after: string | null): InlineDiff | null =>
  before === null || after === null || before === '' || after === '' ? null : inlineDiff(before, after);

// The rows to show, one per variable, in name order.
export const envRows = (diff: EnvDiff): EnvRow[] =>
  diff.changes.map((change) => ({
    key: change.name, name: change.name, status: change.status, before: change.before, after: change.after,
    secret: change.secret, inline: inlineOf(change.before, change.after),
  }));
