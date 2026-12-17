// Environment variables of an image and how they change along its build.
//
// The final environment is in the image config. How it got there is in the
// history, one entry per Dockerfile instruction, and every `ENV` instruction
// is one of them. Replaying those gives each variable's life: the step that
// first set it, and each later step that changed it. No layer is downloaded.
//
// BuildKit records the instruction as written (`ENV PATH=$PATH:/opt/bin`),
// older builders record it with the values already expanded and without the
// quotes. Both are read here, and the config is the authority on the final
// value of every variable.
import type { Step } from './image';

export interface EnvEvent {
  // Step number as shown in the Layers tab, or null for a variable that has no
  // ENV step: it comes with the base image or the builder.
  step: number | null;
  op: string;
  args: string;
  value: string;
  kind: 'added' | 'modified';
}

export interface EnvVar {
  name: string;
  // The value in the image config.
  value: string;
  events: EnvEvent[];
}

// A character that stands for a "$" that must not be expanded, while a value
// is being read.
const LITERAL_DOLLAR = '\u0000';

// The pairs an ENV instruction sets. Handles `A=1 B="two words" C='x'`, escapes,
// the old `ENV key some value` form, and the unquoted spaces that old builders
// leave in the history (`A=two words` is read as A="two words").
export function parseEnvArgs(args: string): { name: string; value: string }[] {
  const text = args.replace(/\\\r?\n\s*/g, ' ').trim();
  const pairs: { name: string; value: string }[] = [];
  let i = 0;
  const skipSpace = () => { while (i < text.length && /\s/.test(text[i])) i++; };

  while (i < text.length) {
    skipSpace();
    let start = i;
    while (i < text.length && text[i] !== '=' && !/\s/.test(text[i])) i++;
    const token = text.slice(start, i);
    if (!token) break;
    if (text[i] !== '=') {
      // `ENV key value`: the rest of the line is the value. Otherwise a word
      // without "=" after a pair is more of the previous value.
      if (!pairs.length) return [{ name: token, value: unquote(text.slice(i).trim()) }];
      pairs[pairs.length - 1].value += ` ${token}`;
      continue;
    }
    i++;
    let value = '';
    start = i;
    while (i < text.length && !/\s/.test(text[i])) {
      const c = text[i];
      if (c === '"' || c === "'") {
        const close = c;
        i++;
        while (i < text.length && text[i] !== close) {
          if (close === '"' && text[i] === '\\' && i + 1 < text.length) {
            i++;
            value += text[i] === '$' ? LITERAL_DOLLAR : text[i];
          } else {
            value += close === "'" && text[i] === '$' ? LITERAL_DOLLAR : text[i];
          }
          i++;
        }
        i++;
      } else if (c === '\\' && i + 1 < text.length) {
        value += text[i + 1] === '$' ? LITERAL_DOLLAR : text[i + 1];
        i += 2;
      } else {
        value += c;
        i++;
      }
    }
    pairs.push({ name: token, value });
  }
  return pairs;
}

const unquote = (value: string): string => (/^(["']).*\1$/s.test(value) ? value.slice(1, -1) : value);

// Replaces $NAME, ${NAME}, ${NAME:-default} and ${NAME:+other} with what the
// variables hold. A name that is not set (it may be a build argument) stays as
// written, so the step still says where the value comes from.
export function expandValue(value: string, env: ReadonlyMap<string, string>): string {
  return value
    .replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?:(:?[-+])([^}]*))?\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (whole, braced: string | undefined, operator: string | undefined, word: string | undefined, bare: string | undefined) => {
      const name = braced ?? bare!;
      const current = env.get(name);
      if (operator) {
        const empty = operator.startsWith(':') ? !current : current === undefined;
        if (operator.endsWith('-')) return empty ? (word ?? '') : current!;
        return empty ? '' : (word ?? '');
      }
      return current === undefined ? whole : current;
    })
    .replaceAll(LITERAL_DOLLAR, '$');
}

// "KEY=value" as the config stores it.
const splitEnv = (entry: string): [string, string] => {
  const eq = entry.indexOf('=');
  return eq < 0 ? [entry, ''] : [entry.slice(0, eq), entry.slice(eq + 1)];
};

// Every variable of the image with the steps that set it, sorted by name.
export function buildEnvHistory(steps: readonly Step[], finalEnv: readonly string[] | null | undefined): EnvVar[] {
  const final = new Map((finalEnv ?? []).map(splitEnv));
  const current = new Map<string, string>();
  const vars = new Map<string, EnvVar>();

  for (const step of steps) {
    if (step.op !== 'ENV') continue;
    // Every value of one instruction is expanded with what was set before it.
    const before = new Map(current);
    for (const { name, value: written } of parseEnvArgs(step.args)) {
      const value = expandValue(written, before);
      const known = current.get(name);
      if (known === value) continue;
      current.set(name, value);
      const variable = vars.get(name) ?? { name, value, events: [] };
      variable.events.push({ step: step.number, op: step.op, args: step.args, value, kind: known === undefined ? 'added' : 'modified' });
      vars.set(name, variable);
    }
  }

  // A Dockerfile cannot unset a variable, so one that the history sets and the
  // config does not have came from reading the history wrong.
  if (final.size) for (const name of vars.keys()) if (!final.has(name)) vars.delete(name);

  for (const [name, value] of final) {
    const variable = vars.get(name);
    if (!variable) {
      vars.set(name, { name, value, events: [{ step: null, op: '', args: '', value, kind: 'added' }] });
      continue;
    }
    variable.value = value;
    // Reading the history can fall short (an argument given at build time, an
    // odd quoting). The config knows what the variable ended up as.
    variable.events[variable.events.length - 1].value = value;
  }
  return [...vars.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

export interface EnvAt {
  name: string;
  value: string;
  // The step that last set the variable up to that point.
  step: number | null;
  // How many times it was set up to that point.
  changes: number;
}

// The environment after the given step. null is the end of the build.
export function envAt(vars: readonly EnvVar[], step: number | null): EnvAt[] {
  const out: EnvAt[] = [];
  for (const variable of vars) {
    const seen = step === null ? variable.events : variable.events.filter((e) => (e.step ?? 0) <= step);
    const last = seen[seen.length - 1];
    if (last) out.push({ name: variable.name, value: last.value, step: last.step, changes: seen.length });
  }
  return out;
}

// For a value such as PATH: what a change added and removed, by entry. null for
// a value that is not a list of absolute paths. A colon alone does not make a
// list: `-XX:-UseBASE64Intrinsics`, a URL or `host:port` have one too.
export function listDelta(before: string, after: string, separator = ':'): { added: string[]; removed: string[] } | null {
  if (!before.includes(separator) && !after.includes(separator)) return null;
  const a = before.split(separator).filter(Boolean);
  const b = after.split(separator).filter(Boolean);
  if (![...a, ...b].every((entry) => entry.startsWith('/'))) return null;
  const added = b.filter((entry) => !a.includes(entry));
  const removed = a.filter((entry) => !b.includes(entry));
  return added.length || removed.length ? { added, removed } : null;
}

const SECRET_NAME = /(^|_)(PASSWORD|PASSWD|PASS|SECRET|TOKEN|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY|SIGNING_?KEY|ENCRYPTION_?KEY|MASTER_?KEY|CREDENTIALS?)(_|$)/i;
// A name that ends like this points at the credential (a file, a URL), says
// what kind or how long it is, or switches something: it is not the credential
// itself. "ID" is not here on purpose, a client secret id is still a secret.
const POINTER_NAME = new RegExp(
  `_(${[
    'FILE', 'FILES', 'PATH', 'DIR', 'DIRECTORY', 'CONFIG', 'URL', 'URI', 'HOST', 'PORT', 'ENABLED', 'MODE', 'TYPE', 'NAME', 'TTL', 'EXPIRY',
    'EXPIRES', 'EXPIRATION', 'LIFETIME', 'ENDPOINT', 'LENGTH', 'PREFIX', 'HEADER', 'FIELD', 'PARAM', 'PARAMETER', 'CLAIM', 'REF', 'POLICY',
    'PROMPT', 'LABEL', 'MIN', 'MAX', 'SIZE', 'STORE', 'MANAGER', 'ENCODER', 'ALGORITHM', 'ALGO', 'ATTEMPTS', 'COUNT', 'DAYS', 'AGE',
    'INTERVAL', 'TIMEOUT', 'RETRIES', 'ITERATIONS', 'REQUIRED', 'REGEX', 'PATTERN', 'FORMAT', 'PROVIDER', 'VALIDATOR', 'SOURCE', 'LOCATION',
  ].join('|')})$`,
  'i',
);

// Names that usually hold a credential. A variable in an image is readable by
// anyone who can pull it. A guess from the name: it flags, it does not prove.
export const looksSecret = (name: string, value = 'x'): boolean => value !== '' && SECRET_NAME.test(name) && !POINTER_NAME.test(name);
