// Secrets that can compromise an image: credentials left in the environment,
// in the build history and in files.
//
// Everything here is a heuristic. A token with a known format is a strong
// signal, a password in a configuration file is a guess from the name of the
// setting, and a file name such as `id_rsa` only says what the file is usually
// for. The scan reports what a person should look at, it does not prove that a
// credential works.
//
// The files are scanned by the layer indexer, in the worker, so a layer is read
// once. What it keeps is a `SecretHit` with a masked sample: the value of a
// secret is never stored in the IndexedDB cache nor shown on the page.
import { looksSecret, parseEnvArgs } from './env';
import type { EnvVar } from './env';
import { cleanCommand } from './image';
import type { HistoryEntry, Step } from './image';
import type { DirNode } from './fs';
import { findNode } from './fs';

export type Severity = 'critical' | 'high' | 'medium' | 'low';
export const SEVERITIES: readonly Severity[] = ['critical', 'high', 'medium', 'low'];
const rank = (severity: Severity): number => SEVERITIES.indexOf(severity);

// What the indexer keeps for a finding in a layer.
export interface SecretHit {
  rule: string;
  path: string;
  // 1-based, 0 when the file itself is the finding (a key file by its name).
  line: number;
  // The line around the secret with the secret replaced by a mask.
  snippet: string;
}

export type FindingSource = 'env' | 'history' | 'file';

export interface Finding {
  key: string;
  source: FindingSource;
  rule: string;
  title: string;
  severity: Severity;
  snippet: string;
  // Name of the environment variable, for the `env` source.
  name: string | null;
  // History step number. Null for a variable that comes with the base image
  // and for files.
  step: number | null;
  // 0-based index of the layer that holds it. Null when the step owns none.
  layer: number | null;
  path: string | null;
  line: number;
  // What the final image holds. Null when it cannot be told.
  presence: 'final' | 'replaced' | 'deleted' | null;
  // The path looks like a test, an example or documentation.
  sample: boolean;
}

const MASK = '****';
// Caps that keep a file full of matches (a bundled key list, a wordlist) from
// filling the index.
export const MAX_FILE_SIZE = 256 << 10;
const MAX_PER_FILE = 20;
const MAX_TRIES = 500;
const CONTEXT_BEFORE = 48;
const CONTEXT_AFTER = 20;

// ---------------------------------------------------------------------------
// Values

const PLACEHOLDER_WORDS = new Set([
  'password', 'passwd', 'pass', 'secret', 'token', 'key', 'apikey', 'api_key', 'api-key', 'changeme', 'change_me', 'change-me', 'changeit',
  'null', 'nil', 'none', 'undefined', 'true', 'false', 'yes', 'no', 'on', 'off', 'required', 'string', 'unset', 'todo', 'tbd', 'fixme', 'empty',
  'example', 'sample', 'dummy', 'redacted', 'placeholder', 'secretkey', 'secret_key', 'your_password', 'yourpassword', 'mypassword',
]);

// A value that stands for a secret instead of being one: a template, a
// reference to another variable, a mask, a path, a word nobody uses as a password.
export function isPlaceholder(value: string): boolean {
  const v = value.trim();
  if (v.length < 3) return true;
  if (PLACEHOLDER_WORDS.has(v.toLowerCase())) return true;
  if (/^[*xX._\-#~=]+$/.test(v)) return true;
  if (/^[$%@<{[(]/.test(v)) return true;
  if (/\$\{|\$\(|\{\{|%\(|<%|<[A-Za-z_ -]+>/.test(v)) return true;
  if (/^(your|my)[_ -]?[\w-]*(password|passwd|secret|token|key)/i.test(v)) return true;
  if (/changeme|change[_-]me|replace[_-]?me|redacted|placeholder|dummy/i.test(v)) return true;
  if (/^(\/|\.\/|~\/)/.test(v) || /^[\w.-]+\.(pem|key|crt|cer|txt|json|ya?ml|properties|p12|jks|pfx|secret|env)$/i.test(v)) return true;
  if (/^[a-z][a-z0-9+.-]*:\/\/[^@\s]*$/i.test(v)) return true;
  return false;
}

// An unquoted value that names a variable or calls a function.
const isReference = (value: string): boolean =>
  /^[\w.]+\(.*\)$/.test(value) || /^(var|local|module|data|each|self|secret|secrets|env|vars|config|settings|params|props|process\.env|os\.environ)\.[\w.[\]*"'-]+$/i.test(value);

export function entropy(value: string): number {
  const chars = [...value];
  if (!chars.length) return 0;
  const counts = new Map<string, number>();
  for (const ch of chars) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let bits = 0;
  for (const n of counts.values()) {
    const p = n / chars.length;
    bits -= p * Math.log2(p);
  }
  return bits;
}

// `spring.datasource.password`, `clientSecret` and `db-pass` read as the
// environment variable names `looksSecret` knows.
const normalizeName = (name: string): string =>
  name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[.\-]/g, '_').toUpperCase();

// ---------------------------------------------------------------------------
// Content rules

interface ContentRule {
  id: string;
  title: string;
  severity: Severity;
  // Lowercase. The pattern runs only when the text has one of them.
  keywords: readonly string[];
  // Lowercase. All of them must be there too.
  requires?: readonly string[];
  // Global, with the `d` flag.
  pattern: RegExp;
  // The capture group that holds the secret. The whole match when absent.
  group?: number;
  // Characters of the secret kept in the sample, for the fixed prefix of a token.
  reveal?: number;
  // The match is not a secret itself (the header of a key): show it as it is.
  plain?: boolean;
  paths?: RegExp;
  accept?: (secret: string, match: RegExpExecArray, text: string) => boolean;
}

// A key header with nothing under it is the text of a manual or a library, not a key.
function hasKeyBody(_: string, match: RegExpExecArray, text: string): boolean {
  const from = match.index + match[0].length;
  const end = text.indexOf('-----END', from);
  const body = text.slice(from, end < 0 ? from + 4000 : end).replace(/\\[nr]|\s/g, '');
  return body.length >= 64 && body.replace(/[A-Za-z0-9+/=:,.-]/g, '').length <= body.length * 0.1;
}

const RULES: ContentRule[] = [
  { id: 'private-key', title: 'Private key', severity: 'critical', keywords: ['private key-----'], plain: true, accept: hasKeyBody,
    pattern: /-----BEGIN (?:RSA |DSA |EC |OPENSSH |PGP )?PRIVATE KEY(?: BLOCK)?-----/gd },
  { id: 'private-key-encrypted', title: 'Encrypted private key', severity: 'high', keywords: ['encrypted private key-----'], plain: true, accept: hasKeyBody,
    pattern: /-----BEGIN ENCRYPTED PRIVATE KEY-----/gd },
  { id: 'aws-access-key', title: 'AWS access key ID', severity: 'medium', keywords: ['akia', 'asia', 'abia', 'acca'], group: 1, reveal: 4,
    pattern: /\b((?:AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16})\b/gd, accept: (s) => !/EXAMPLE/.test(s) },
  { id: 'aws-secret-key', title: 'AWS secret access key', severity: 'critical', keywords: ['aws'], group: 1,
    pattern: /aws_?secret_?(?:access_?)?key["']?\s*[:=]\s*["']?([A-Za-z0-9/+=]{40})(?![A-Za-z0-9/+=])/gid, accept: (s) => !/EXAMPLE/i.test(s) && !isPlaceholder(s) },
  { id: 'github-token', title: 'GitHub token', severity: 'critical', keywords: ['ghp_', 'gho_', 'ghu_', 'ghs_', 'ghr_'], group: 1, reveal: 4,
    pattern: /\b(gh[pousr]_[A-Za-z0-9]{36,255})\b/gd },
  { id: 'github-pat', title: 'GitHub token', severity: 'critical', keywords: ['github_pat_'], group: 1, reveal: 11,
    pattern: /\b(github_pat_[A-Za-z0-9_]{22,255})\b/gd },
  { id: 'gitlab-token', title: 'GitLab token', severity: 'critical', keywords: ['glpat-'], group: 1, reveal: 6,
    pattern: /\b(glpat-[A-Za-z0-9_-]{20,})\b/gd },
  { id: 'slack-token', title: 'Slack token', severity: 'critical', keywords: ['xox'], group: 1, reveal: 5,
    pattern: /\b(xox[abposr]-[A-Za-z0-9-]{10,})\b/gd },
  { id: 'slack-webhook', title: 'Slack webhook', severity: 'high', keywords: ['hooks.slack.com'], group: 2,
    pattern: /(https:\/\/hooks\.slack\.com\/services\/T[A-Za-z0-9]{8,}\/B[A-Za-z0-9]{8,}\/)([A-Za-z0-9]{20,})/gd },
  { id: 'google-api-key', title: 'Google API key', severity: 'medium', keywords: ['aiza'], group: 1, reveal: 4,
    pattern: /\b(AIza[0-9A-Za-z_-]{35})\b/gd },
  { id: 'stripe-key', title: 'Stripe live key', severity: 'critical', keywords: ['_live_'], group: 1, reveal: 8,
    pattern: /\b((?:sk|rk)_live_[0-9A-Za-z]{20,99})\b/gd },
  { id: 'npm-token', title: 'npm token', severity: 'critical', keywords: ['npm_'], group: 1, reveal: 4,
    pattern: /\b(npm_[A-Za-z0-9]{36})\b/gd },
  { id: 'npm-auth', title: 'npm registry token', severity: 'high', keywords: ['_authtoken'], group: 1,
    pattern: /_authToken\s*=\s*["']?([^\s"']+)/gd, accept: (s) => !isPlaceholder(s) },
  { id: 'pypi-token', title: 'PyPI token', severity: 'critical', keywords: ['pypi-agei'], group: 1, reveal: 5,
    pattern: /\b(pypi-AgEIcHlwaS5vcmc[A-Za-z0-9_-]{50,})/gd },
  { id: 'sendgrid-key', title: 'SendGrid key', severity: 'critical', keywords: ['sg.'], group: 1, reveal: 3,
    pattern: /\b(SG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43})\b/gd },
  { id: 'openai-key', title: 'OpenAI key', severity: 'critical', keywords: ['sk-'], group: 1, reveal: 3,
    pattern: /\b(sk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{40,}|sk-[A-Za-z0-9]{20}T3BlbkFJ[A-Za-z0-9]{20})/gd },
  { id: 'anthropic-key', title: 'Anthropic key', severity: 'critical', keywords: ['sk-ant-'], group: 1, reveal: 7,
    pattern: /\b(sk-ant-[a-z0-9]{2,10}-[A-Za-z0-9_-]{60,})/gd },
  { id: 'huggingface-token', title: 'Hugging Face token', severity: 'critical', keywords: ['hf_'], group: 1, reveal: 3,
    pattern: /\b(hf_[A-Za-z0-9]{34})\b/gd },
  { id: 'dockerhub-token', title: 'Docker Hub token', severity: 'critical', keywords: ['dckr_pat_'], group: 1, reveal: 9,
    pattern: /\b(dckr_pat_[A-Za-z0-9_-]{27,})/gd },
  { id: 'digitalocean-token', title: 'DigitalOcean token', severity: 'critical', keywords: ['dop_v1_'], group: 1, reveal: 7,
    pattern: /\b(dop_v1_[a-f0-9]{64})\b/gd },
  { id: 'azure-storage-key', title: 'Azure storage account key', severity: 'critical', keywords: ['accountkey='], group: 1,
    pattern: /AccountKey=([A-Za-z0-9+/]{86}==)/gd },
  { id: 'jwt', title: 'JSON Web Token', severity: 'medium', keywords: ['eyj'], group: 1, reveal: 3,
    pattern: /\b(eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/gd },
  { id: 'url-credentials', title: 'Password in a URL', severity: 'high', keywords: ['://'], requires: ['@'], group: 3,
    pattern: /\b([a-z][a-z0-9+.-]{1,14}):\/\/([^\s:@/'"<>\\]{1,64}):([^\s:@/'"<>\\]{3,128})@([A-Za-z0-9][A-Za-z0-9.-]*)/gid,
    accept: (s, m) => !isPlaceholder(s) && !/(^|\.)example\.(com|org|net)$/i.test(m[4]) },
  { id: 'auth-header', title: 'Authorization header', severity: 'high', keywords: ['authorization'], group: 1,
    pattern: /authorization["']?\s*[:=]\s*["']?(?:bearer|basic|token)\s+([A-Za-z0-9._~+/=-]{16,})/gid,
    accept: (s) => !isPlaceholder(s) && entropy(s) >= 3 },
  { id: 'docker-auth', title: 'Docker registry credentials', severity: 'high', keywords: ['"auth"'], group: 1, paths: /(^|\/)(\.docker\/config\.json|\.dockercfg)$/,
    pattern: /"auth"\s*:\s*"([A-Za-z0-9+/=]{8,})"/gd },
];

// Secrets that only make sense in a command line (the history of a build).
const COMMAND_RULES: ContentRule[] = [
  { id: 'cli-secret', title: 'Secret passed on the command line', severity: 'high', keywords: ['--'], group: 2,
    pattern: /(?<![\w-])--(?:password|passwd|pass|token|secret|api-?key|access-?key|secret-?key|auth-?token|client-?secret|private-?key)(?:=|\s+)(["']?)([^\s"'`$]{3,})/gid,
    accept: (s) => !s.startsWith('-') && !isPlaceholder(s) },
  { id: 'cli-user', title: 'Password passed to a command', severity: 'high', keywords: ['-u', '--user'], group: 1,
    pattern: /(?<=\s)(?:-u|--user|--proxy-user)(?:\s+|=)["']?[^\s:"'$]+:([^\s"'$]{3,})/gd, accept: (s) => !isPlaceholder(s) },
  { id: 'chpasswd', title: 'Account password set in the build', severity: 'high', keywords: ['chpasswd'], group: 1,
    pattern: /echo\s+["']?[^\s:"'|]+:([^\s"'|]{3,})["']?\s*\|\s*chpasswd/gd, accept: (s) => !isPlaceholder(s) },
  { id: 'htpasswd-cli', title: 'Password passed to htpasswd', severity: 'high', keywords: ['htpasswd'], group: 1,
    pattern: /htpasswd\s+-[a-zA-Z]*b[a-zA-Z]*\s+\S+\s+\S+\s+["']?([^\s"'$]{3,})/gd, accept: (s) => !isPlaceholder(s) },
  { id: 'sshpass', title: 'Password passed to sshpass', severity: 'high', keywords: ['sshpass'], group: 1,
    pattern: /sshpass\s+-p\s*["']?([^\s"'$]{3,})/gd, accept: (s) => !isPlaceholder(s) },
];

const EXTRA_TITLES: Record<string, { title: string; severity: Severity }> = {
  'config-secret': { title: 'Password or secret in a configuration', severity: 'high' },
  'env-name': { title: 'Secret in an environment variable', severity: 'high' },
  'env-setting': { title: 'Password or secret in an environment variable', severity: 'high' },
  'build-arg': { title: 'Secret passed as a build argument', severity: 'high' },
};

// ---------------------------------------------------------------------------
// Settings in configuration files: `name = value` where the name says secret

// A name that starts with `-D` is a Java system property on a command line.
const ASSIGNMENT = /(?<![\w.-])(?:-D)?["']?([A-Za-z_][\w.-]{1,63})["']?[ \t]*[=:][ \t]*(?:"([^"\n]{3,200})"|'([^'\n]{3,200})'|([^\s#"',;&<>]{3,200}))/gd;
// `<password>value</password>`
const XML_SETTING = /<([A-Za-z][\w.-]{1,63})>\s*([^<\n]{3,200}?)\s*<\/\1>/gd;
const ASSIGNMENT_HINT = /pass|secret|token|key|credential/;

const isSettingSecret = (name: string, value: string, bare: boolean): boolean =>
  looksSecret(normalizeName(name), value) && !isPlaceholder(value) && !(bare && isReference(value));

// Only the lines that mention a secret-like word are read as settings: most of
// a configuration file is something else, and the patterns are the costly part.
const HINT_LINE = /^[^\n]*(?:pass|secret|token|key|credential)[^\n]*$/gim;
const MAX_LINES = 2000;

// Where the comment of a line starts, or its length. `#` begins one at the start
// of the line or after a space, outside quotes. A line that is only a comment
// (`;`, `//`, `<!--` too) is not a setting: what a file shows as a sample or
// keeps commented out is not what the image runs with.
function commentAt(line: string): number {
  if (/^\s*(;|\/\/|<!--)/.test(line)) return 0;
  let quote = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === quote && line[i - 1] !== '\\') quote = '';
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) {
      return i;
    }
  }
  return line.length;
}

// `${NAME:?message}`, `${NAME:-default}`, `${NAME:0:4}`: a shell parameter
// expansion, where what follows the name is an operator and not an assignment.
// The message of `:?`, the alternative of `:+` and the offset of `:0:4` are text
// for a person or for the script, never a credential, but the default of `:-`
// and `:=` is a literal the script falls back on. Gives the span of what to
// judge (the default, without the operator and the closing brace), or null.
function expansionValue(line: string, name: [number, number], group: number, start: number, end: number): [number, number] | null {
  if (line.slice(name[0] - 2, name[0]) !== '${') return [start, end];
  // A quoted value after the name is not a form the shell reads.
  if (group !== 4) return null;
  if (line[name[1]] === ':') {
    if (line[start] !== '-' && line[start] !== '=') return null;
    start++;
  }
  const close = line.indexOf('}', start);
  return [start, close >= 0 && close < end ? close : end];
}

function settings(text: string): Candidate[] {
  const found: Candidate[] = [];
  const take = (pattern: RegExp, valueGroups: number[], line: string, offset: number, limit: number) => {
    pattern.lastIndex = 0;
    for (let m: RegExpExecArray | null, tries = 0; (m = pattern.exec(line)) && m.index < limit && tries < MAX_TRIES; tries++) {
      const group = valueGroups.find((g) => m![g] !== undefined);
      if (group === undefined) continue;
      let [start, end] = m.indices![group] ?? [-1, -1];
      if (start < 0) continue;
      const name = m.indices![1];
      if (!name) continue;
      if (pattern === ASSIGNMENT) {
        const span = expansionValue(line, name, group, start, end);
        if (!span) continue;
        [start, end] = span;
      }
      if (!isSettingSecret(m[1], line.slice(start, end), group === 4)) continue;
      // `$token = $next` in a script is a variable, only a quoted value is a literal.
      if (group === 4 && line[name[0] - 1] === '$') continue;
      found.push({ rule: 'config-secret', severity: 'high', start: offset + start, end: offset + end, masked: MASK });
    }
  };
  HINT_LINE.lastIndex = 0;
  for (let m: RegExpExecArray | null, lines = 0; (m = HINT_LINE.exec(text)) && lines < MAX_LINES && found.length < 100; lines++) {
    const limit = commentAt(m[0]);
    take(ASSIGNMENT, [2, 3, 4], m[0], m.index, limit);
    take(XML_SETTING, [2], m[0], m.index, limit);
  }
  return found;
}

// ---------------------------------------------------------------------------
// Where to look

const BINARY = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'ico', 'bmp', 'webp', 'tif', 'tiff', 'woff', 'woff2', 'ttf', 'otf', 'eot', 'so', 'a', 'o', 'ko', 'dll', 'exe', 'dylib',
  'class', 'jar', 'war', 'ear', 'zip', 'gz', 'tgz', 'bz2', 'xz', 'zst', 'lz4', '7z', 'rar', 'pyc', 'pyo', 'whl', 'mo', 'db', 'sqlite', 'sqlite3',
  'bin', 'dat', 'pdf', 'mp3', 'mp4', 'mkv', 'avi', 'mov', 'wav', 'ogg', 'flac', 'iso', 'img', 'pack', 'idx', 'map', 'node', 'wasm',
]);

// What the distribution installs, and what package managers keep. A secret
// there is a vendor file, not a mistake in this image, and these directories
// hold most of the bytes of a layer.
const SKIP_PREFIXES = [
  'usr/share/', 'usr/lib/', 'usr/lib64/', 'usr/libexec/', 'usr/include/', 'usr/bin/', 'usr/sbin/', 'bin/', 'sbin/', 'lib/', 'lib64/',
  'var/lib/dpkg/', 'var/lib/apt/', 'var/lib/rpm/', 'var/cache/', 'proc/', 'sys/', 'dev/',
];
const SKIP_FRAGMENTS = [
  '/node_modules/', '/site-packages/', '/dist-packages/', '/.cache/', '/.npm/', '/.m2/repository/', '/.gradle/caches/', '/.cargo/registry/',
  '/go/pkg/mod/', '/.git/objects/', '/.nuget/packages/',
];

// Files every distribution ships with sample settings in them.
const SKIP_FILES = /(^|\/)(nsswitch\.conf|openssl\.cnf(\.dist)?)$/;

export function isNoise(path: string): boolean {
  if (SKIP_FILES.test(path)) return true;
  if (SKIP_PREFIXES.some((prefix) => path.startsWith(prefix))) return true;
  const rooted = `/${path}`;
  return SKIP_FRAGMENTS.some((fragment) => rooted.includes(fragment));
}

const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
const extensionOf = (name: string): string => {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
};

// A name that says the file is not text (an image, a library, an archive).
export const hasBinaryExtension = (path: string): boolean => BINARY.has(extensionOf(baseName(path)));

export function shouldScanContent(path: string, size: number): boolean {
  if (size < 8 || size > MAX_FILE_SIZE || isNoise(path)) return false;
  return !hasBinaryExtension(path);
}

// A NUL byte in the first bytes: a binary file, or text in UTF-16.
export const looksBinary = (bytes: Uint8Array): boolean => bytes.subarray(0, 2048).includes(0);

const CONFIG_EXTENSIONS = new Set([
  'properties', 'env', 'conf', 'cfg', 'cnf', 'ini', 'yml', 'yaml', 'json', 'xml', 'toml', 'config', 'settings', 'sh', 'bash', 'zsh', 'ps1',
  'tf', 'tfvars', 'gradle', 'plist', 'bat', 'cmd', 'secret', 'secrets',
]);
const CONFIG_NAMES = /^(\.env(\..+)?|\.npmrc|\.pypirc|\.netrc|_netrc|\.pgpass|\.my\.cnf|\.s3cfg|\.boto|\.dockercfg|\.git-credentials|credentials|.*(secret|credential|passw|token).*)$/i;

// Files where `name = value` is a setting. In source code the same shape is
// an assignment of a variable, and the names would flag far too much.
export function isConfigLike(path: string): boolean {
  const name = baseName(path);
  return CONFIG_EXTENSIONS.has(extensionOf(name)) || CONFIG_NAMES.test(name) || path.startsWith('etc/');
}

// Paths that hold what a test, an example or a manual would: a finding there is
// usually a sample, not a leak. `snakeoil` is the key Debian's ssl-cert package
// ships and everybody has.
const SAMPLE_DIRECTORY = /(^|\/)(tests?|__tests__|testdata|test[-_]data|testing|specs?|fixtures?|examples?|samples?|docs?|demos?|mocks?|e2e)(\/|$)/i;
const SAMPLE_FILE = /(\.(example|sample|template|dist|tpl|tmpl)|[-_.](example|sample|template))(\.[a-z]+)?$/i;
export const isSamplePath = (path: string): boolean => SAMPLE_DIRECTORY.test(path) || SAMPLE_FILE.test(baseName(path)) || /snakeoil/i.test(path);

interface PathRule {
  id: string;
  title: string;
  severity: Severity;
  test: (path: string, name: string) => boolean;
}

// Files that are secret by what they are. Reported only when the content scan
// found nothing in them: a key file with a key inside is already a finding.
const PATH_RULES: PathRule[] = [
  { id: 'ssh-key-file', title: 'SSH private key file', severity: 'critical',
    test: (_, n) => /^id_(rsa|dsa|ecdsa|ed25519)(_sk)?$/.test(n) || /^ssh_host_\w+_key$/.test(n) },
  { id: 'netrc-file', title: 'Credentials file (.netrc)', severity: 'high', test: (_, n) => n === '.netrc' || n === '_netrc' },
  { id: 'pgpass-file', title: 'PostgreSQL password file', severity: 'high', test: (_, n) => n === '.pgpass' },
  { id: 'git-credentials-file', title: 'Stored Git credentials', severity: 'high', test: (_, n) => n === '.git-credentials' },
  { id: 'aws-credentials-file', title: 'AWS credentials file', severity: 'high', test: (p) => /(^|\/)\.aws\/credentials$/.test(p) },
  { id: 'kube-config-file', title: 'Kubernetes client configuration', severity: 'medium', test: (p) => /(^|\/)\.kube\/config$/.test(p) },
  { id: 'terraform-state-file', title: 'Terraform state', severity: 'medium', test: (_, n) => /^terraform\.tfstate(\.backup)?$/.test(n) },
  { id: 'env-file', title: 'Environment file', severity: 'medium',
    test: (_, n) => /^\.env(\.[\w.-]+)?$/.test(n) && !/\.(example|sample|template|dist|tpl|tmpl)$/.test(n) },
  { id: 'keystore-file', title: 'Key store', severity: 'medium', test: (_, n) => /\.(pfx|p12|jks|keystore|kdbx|ppk)$/.test(n) },
  { id: 'history-file', title: 'Shell history', severity: 'medium', test: (_, n) => /^\.[a-z_]*_history$/.test(n) },
];

const pathRule = (path: string): PathRule | undefined => {
  const name = baseName(path).toLowerCase();
  return PATH_RULES.find((rule) => rule.test(path.toLowerCase(), name));
};

const TITLES = new Map<string, { title: string; severity: Severity }>([
  ...RULES.map((r): [string, { title: string; severity: Severity }] => [r.id, r]),
  ...COMMAND_RULES.map((r): [string, { title: string; severity: Severity }] => [r.id, r]),
  ...PATH_RULES.map((r): [string, { title: string; severity: Severity }] => [r.id, r]),
  ...Object.entries(EXTRA_TITLES),
]);

export const ruleTitle = (rule: string): string => TITLES.get(rule)?.title ?? rule;
const ruleSeverity = (rule: string): Severity => TITLES.get(rule)?.severity ?? 'medium';

// ---------------------------------------------------------------------------
// Finding secrets in a text

interface Candidate {
  rule: string;
  severity: Severity;
  // Offsets of the secret in the text.
  start: number;
  end: number;
  // What is shown in its place.
  masked: string;
}

function candidates(path: string, text: string, options: { settings: boolean; commands?: boolean }): Candidate[] {
  const lower = text.toLowerCase();
  const found: Candidate[] = [];
  for (const rule of options.commands ? [...RULES, ...COMMAND_RULES] : RULES) {
    if (rule.paths && !rule.paths.test(path)) continue;
    if (!rule.keywords.some((keyword) => lower.includes(keyword))) continue;
    if (rule.requires && !rule.requires.every((fragment) => lower.includes(fragment))) continue;
    rule.pattern.lastIndex = 0;
    let accepted = 0;
    for (let m: RegExpExecArray | null, tries = 0; (m = rule.pattern.exec(text)) && tries < MAX_TRIES && accepted < MAX_PER_FILE; tries++) {
      const [start, end] = rule.group ? (m.indices![rule.group] ?? [-1, -1]) : [m.index, m.index + m[0].length];
      if (start < 0) continue;
      const secret = text.slice(start, end);
      if (rule.accept && !rule.accept(secret, m, text)) continue;
      accepted++;
      found.push({ rule: rule.id, severity: rule.severity, start, end, masked: rule.plain ? secret : secret.slice(0, rule.reveal ?? 0) + MASK });
    }
  }
  if (options.settings && ASSIGNMENT_HINT.test(lower)) found.push(...settings(text));
  return found;
}

const lineAt = (text: string, index: number): number => {
  let line = 1;
  for (let i = text.indexOf('\n'); i !== -1 && i < index; i = text.indexOf('\n', i + 1)) line++;
  return line;
};

// The line around a secret, with it and any other secret near it masked.
function snippetOf(text: string, target: Candidate, all: readonly Candidate[]): string {
  const lineStart = text.lastIndexOf('\n', target.start - 1) + 1;
  let lineEnd = text.indexOf('\n', target.end);
  if (lineEnd < 0) lineEnd = text.length;
  const from = Math.max(lineStart, target.start - CONTEXT_BEFORE);
  const to = Math.min(lineEnd, target.end + CONTEXT_AFTER);
  let out = '';
  let cursor = from;
  for (const c of [...all].filter((c) => c.end > from && c.start < to).sort((a, b) => a.start - b.start)) {
    if (c.end <= cursor) continue;
    out += text.slice(cursor, Math.max(cursor, c.start)) + c.masked;
    cursor = c.end;
  }
  out += text.slice(cursor, to);
  return ((from > lineStart ? '...' : '') + out + (to < lineEnd ? '...' : '')).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
}

// Two rules often match the same secret (a token in a URL): keep the most
// severe one, the first of them.
function distinct(found: readonly Candidate[]): Candidate[] {
  const kept: Candidate[] = [];
  for (const c of [...found].sort((a, b) => rank(a.severity) - rank(b.severity) || a.start - b.start)) {
    if (!kept.some((k) => c.start < k.end && k.start < c.end)) kept.push(c);
  }
  return kept.sort((a, b) => a.start - b.start).slice(0, MAX_PER_FILE);
}

export function scanText(path: string, text: string): SecretHit[] {
  const found = candidates(path, text, { settings: isConfigLike(path) });
  return distinct(found).map((c) => ({ rule: c.rule, path, line: lineAt(text, c.start), snippet: snippetOf(text, c, found) }));
}

const decoder = new TextDecoder();

// What the indexer calls for a file of a layer. `content` is null when the file
// was not read (too large, binary by name): only its name can tell then.
export function scanFile(path: string, content: Uint8Array | null): SecretHit[] {
  if (isNoise(path)) return [];
  if (content && !looksBinary(content)) {
    const hits = scanText(path, decoder.decode(content));
    if (hits.length) return hits;
  }
  const rule = pathRule(path);
  return rule ? [{ rule: rule.id, path, line: 0, snippet: '' }] : [];
}

// ---------------------------------------------------------------------------
// Environment, build history and files, as findings

interface ValueHit {
  rule: string;
  snippet: string;
}

// What one `NAME=value` holds. A format the scan knows wins over the name.
function valueHits(name: string, value: string, nameRule: string, commands = false): ValueHit[] {
  const found = candidates('', value, { settings: true, commands });
  // A setting found inside a variable (`JAVA_OPTS=-Dapp.password=...`) is not in a configuration file.
  const named = (rule: string) => (nameRule === 'env-name' && rule === 'config-secret' ? 'env-setting' : rule);
  if (found.length) return distinct(found).map((c) => ({ rule: named(c.rule), snippet: `${name}=${snippetOf(value, c, found)}` }));
  return looksSecret(name, value) ? [{ rule: nameRule, snippet: `${name}=${MASK}` }] : [];
}

function make(partial: Partial<Finding> & Pick<Finding, 'source' | 'rule' | 'snippet'>, order: number): Finding {
  const sample = partial.path ? isSamplePath(partial.path) : false;
  const severity = sample ? 'low' : ruleSeverity(partial.rule);
  return {
    name: null, step: null, layer: null, path: null, line: 0, presence: null,
    ...partial,
    key: `${partial.source}:${order}`,
    title: ruleTitle(partial.rule),
    severity,
    sample,
  };
}

// One finding for each step that sets a secret. A secret set early and
// replaced later is still in the layer of the early step, and it is a finding.
export function scanEnv(vars: readonly EnvVar[]): Finding[] {
  const out: Finding[] = [];
  for (const variable of vars) {
    variable.events.forEach((event, i) => {
      for (const hit of valueHits(variable.name, event.value, 'env-name')) {
        out.push(make({ source: 'env', rule: hit.rule, snippet: hit.snippet, name: variable.name, step: event.step, presence: i === variable.events.length - 1 ? 'final' : 'replaced' }, out.length));
      }
    });
  }
  return out;
}

// What an instruction of the build says. `history` is the config history as
// the registry has it, since the build arguments only survive in the raw line.
export function scanHistory(history: readonly HistoryEntry[], steps: readonly Step[]): Finding[] {
  const out: Finding[] = [];
  history.forEach((entry, i) => {
    const raw = entry.created_by ?? '';
    if (!raw) return;
    const step = steps[i];
    const where = { source: 'history' as const, step: i + 1, layer: step?.layer?.index ?? null };
    const add = (hit: ValueHit) => out.push(make({ ...where, rule: hit.rule, snippet: hit.snippet }, out.length));

    const { op, args } = cleanCommand(raw);
    if (op === 'ENV') return;
    // BuildKit: "|2 A=1 B=2 /bin/sh -c cmd" lists the build arguments of the step.
    let command = args;
    const given = raw.match(/^(?:RUN )?\|(\d+) /);
    if (given) {
      let rest = raw.slice(given[0].length);
      for (let n = Number(given[1]); n > 0; n--) {
        const pair = rest.match(/^([A-Za-z_][A-Za-z0-9_]*)=(\S*)\s*/);
        if (!pair) break;
        rest = rest.slice(pair[0].length);
        for (const hit of valueHits(pair[1], pair[2], 'build-arg')) add(hit);
      }
      // The arguments are reported above, the command is what is left.
      command = rest.replace(/^\/bin\/sh -c\s+/, '').replace(/\s*# buildkit\s*$/, '');
    }
    if (op === 'ARG') {
      for (const pair of parseEnvArgs(args)) for (const hit of valueHits(pair.name, pair.value, 'build-arg')) add(hit);
      return;
    }
    const text = command.replace(/\\\r?\n/g, ' ');
    const found = candidates('', text, { settings: true, commands: true });
    for (const c of distinct(found)) add({ rule: c.rule, snippet: snippetOf(text, c, found) });
  });
  return out;
}

// An instruction as the tabs show it, with what the scan finds in it masked, so
// a secret reported here is not shown anyway in the line that holds it.
export function maskInstruction(op: string, args: string): string {
  if (op === 'ENV' || op === 'ARG') {
    const pairs = parseEnvArgs(args).map((p) => ({ ...p, secret: valueHits(p.name, p.value, 'env-name').length > 0 }));
    return pairs.some((p) => p.secret) ? pairs.map((p) => `${p.name}=${p.secret ? MASK : p.value}`).join(' ') : args;
  }
  const found = candidates('', args, { settings: true, commands: true });
  let out = '';
  let cursor = 0;
  for (const c of [...found].sort((a, b) => a.start - b.start)) {
    if (c.end <= cursor) continue;
    out += args.slice(cursor, Math.max(cursor, c.start)) + c.masked;
    cursor = c.end;
  }
  return out + args.slice(cursor);
}

// The findings in the files of every layer, base first.
export function fileFindings(layers: readonly { secrets?: readonly SecretHit[] }[]): Finding[] {
  const out: Finding[] = [];
  layers.forEach((layer, index) => {
    for (const hit of layer.secrets ?? []) {
      out.push(make({ source: 'file', rule: hit.rule, snippet: hit.snippet, path: hit.path, line: hit.line, layer: index }, out.length));
    }
  });
  return out;
}

// Whether each file finding is still in the final filesystem. A later layer
// that deletes or rewrites the file does not remove it from the layer that wrote
// it, and anyone who pulls the image can read that layer.
export function withPresence(findings: readonly Finding[], tree: DirNode): Finding[] {
  return findings.map((f) => {
    if (f.source !== 'file' || f.path === null) return f;
    const node = findNode(tree, f.path);
    return { ...f, presence: !node ? 'deleted' : node.layer === f.layer ? 'final' : 'replaced' };
  });
}

const ORDER: Record<FindingSource, number> = { env: 0, history: 1, file: 2 };

export function sortFindings(findings: readonly Finding[]): Finding[] {
  return [...findings].sort(
    (a, b) =>
      rank(a.severity) - rank(b.severity) ||
      ORDER[a.source] - ORDER[b.source] ||
      (a.step ?? a.layer ?? 0) - (b.step ?? b.layer ?? 0) ||
      (a.path ?? a.name ?? '').localeCompare(b.path ?? b.name ?? '') ||
      a.line - b.line,
  );
}

export function countBySeverity(findings: readonly Finding[]): Record<Severity, number> {
  const counts: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const f of findings) counts[f.severity]++;
  return counts;
}
