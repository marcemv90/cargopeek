// Which files are worth comparing between two tags. The whole filesystem is
// not: libraries, binaries and package data change with every rebuild and say
// nothing. What breaks a deployment is what decides how the container starts and
// what it is told: the entrypoint and the scripts it runs, the configuration,
// and the environment variables those read.
import type { ContainerConfig } from './image';
import { hasBinaryExtension, isNoise, isSamplePath } from './secrets';

// Larger than this is not a script or a configuration file, and is not hashed.
export const MAX_COMPARE_SIZE = 256 << 10;

export type Category = 'entrypoint' | 'script' | 'config';

export const CATEGORY_LABEL: Record<Category, string> = { entrypoint: 'Entrypoint', script: 'Script', config: 'Configuration' };
export const CATEGORIES: readonly Category[] = ['entrypoint', 'script', 'config'];

const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
const extensionOf = (name: string): string => {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
};

const SCRIPT_EXTENSIONS = new Set(['sh', 'bash', 'zsh', 'ksh', 'ash', 'dash']);
const CONFIG_EXTENSIONS = new Set(['conf', 'cnf', 'cfg', 'ini', 'toml', 'properties', 'env', 'yaml', 'yml']);
const DATA_EXTENSIONS = new Set(['json', 'xml']);

// JSON and XML are everywhere in an image, and mostly are not settings.
const CONFIG_DIRECTORY = /(^|\/)(etc|config|configs|conf|conf\.d|settings|cfg)\//i;
const CONFIG_DATA_NAME = /^(config|configuration|settings|appsettings|application|web|app|server)(\..+)?\.(json|xml)$/i;
const NOT_CONFIG = /(^|\/)(package(-lock)?\.json|composer\.(json|lock)|tsconfig[^/]*\.json|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock|poetry\.lock|Gemfile\.lock|\.eslintrc[^/]*|\.prettierrc[^/]*)$/i;
const DOTENV = /(^|\/)\.env(\..+)?$/;

// What the distribution keeps in /etc and nobody edits on purpose.
const ETC_NOISE = new RegExp(
  `^etc/(${[
    'ssl/(certs|private)', 'ca-certificates', 'alternatives', 'ld\\.so', 'passwd', 'group', 'shadow', 'gshadow', 'subuid', 'subgid', 'hosts',
    'hostname', 'resolv\\.conf', 'mtab', 'os-release', 'debian_version', 'alpine-release', 'issue', 'machine-id', 'localtime', 'timezone',
    'mime\\.types', 'magic', 'apt/', 'dpkg/', 'apk/', 'pki/', 'pam\\.d/', 'security/', 'systemd/', 'X11/', 'ldap/', 'java-[^/]+/', 'fonts/',
    'terminfo', 'ssl-cert', 'gss/', 'selinux/', 'sysctl\\.d/', 'rc[0-9S]?\\.d/',
  ].join('|')})`,
);
const BACKUP = /-$|~$|\.(bak|orig|dpkg-\w+|ucf-\w+)$/;

const ENTRYPOINT_NAME = /^(docker-)?entrypoint([-_.].*)?$/i;
const ENTRYPOINT_DIRECTORY = /(^|\/)(docker-)?entrypoint(-[a-z]+)?\.d\/|(^|\/)cont-init\.d\/|(^|\/)s6-overlay\/|(^|\/)services\.d\//;
const STARTUP_NAME = /^(start|startup|run|launch|boot|init|setup|bootstrap|wait-for[-\w]*|healthcheck|docker-healthcheck)([-_.].*)?$/i;
// Where an image puts the programs it adds, as opposed to what the distribution does.
const SCRIPT_DIRECTORY = /^(usr\/local\/s?bin|opt\/.+\/s?bin|scripts?|app|srv|home\/[^/]+|root)\/|^[^/]+$/;

const HEAVY_FRAGMENTS = ['/node_modules/', '/site-packages/', '/dist-packages/', '/.git/', '/vendor/bundle/', '/go/pkg/mod/'];
const heavy = (path: string): boolean => {
  const rooted = `/${path}`;
  return HEAVY_FRAGMENTS.some((fragment) => rooted.includes(fragment));
};

const isExecutable = (mode: number): boolean => (mode & 0o111) !== 0;

// What a file is for, from its path, mode and size alone. entries holds the
// paths the images start (see `startPaths`); a path in it counts as the entrypoint
// whatever it is called.
export function classifyFile(path: string, mode: number, size: number, entries: ReadonlySet<string> = new Set()): Category | null {
  if (size > MAX_COMPARE_SIZE || heavy(path) || hasBinaryExtension(path)) return null;
  if (entries.has(path)) return 'entrypoint';
  const name = baseName(path);
  const extension = extensionOf(name);
  const script = SCRIPT_EXTENSIONS.has(extension);
  const runnable = script || isExecutable(mode);
  if (ENTRYPOINT_DIRECTORY.test(path) && !isSamplePath(path)) return 'entrypoint';
  if (ENTRYPOINT_NAME.test(name) && (runnable || !extension)) return 'entrypoint';

  const noise = isNoise(path) || isSamplePath(path);
  if (!noise) {
    if (script) return 'script';
    if (runnable && SCRIPT_DIRECTORY.test(path) && !extension) return 'script';
    if (runnable && STARTUP_NAME.test(name)) return 'script';
  } else if (script && STARTUP_NAME.test(name) && !isSamplePath(path)) {
    return 'script';
  }

  if (noise || NOT_CONFIG.test(path) || BACKUP.test(name)) return null;
  if (path.startsWith('etc/')) return ETC_NOISE.test(path) ? null : 'config';
  if (CONFIG_EXTENSIONS.has(extension) || DOTENV.test(path)) return 'config';
  if (DATA_EXTENSIONS.has(extension) && (CONFIG_DIRECTORY.test(path) || CONFIG_DATA_NAME.test(name))) return 'config';
  return null;
}

// The files the indexer hashes: the ones that may be compared, plus any small
// executable that is not part of the distribution (an entrypoint with no
// telling name). Decided from the entry alone, as the indexer does not know the
// config of the image.
export function wantsHash(path: string, mode: number, size: number): boolean {
  if (size === 0 || size > MAX_COMPARE_SIZE || heavy(path) || hasBinaryExtension(path)) return false;
  if (classifyFile(path, mode, size) !== null) return true;
  return isExecutable(mode) && !isNoise(path);
}

// ---------------------------------------------------------------------------
// The files an image starts

const SEARCH = ['usr/local/sbin', 'usr/local/bin', 'usr/sbin', 'usr/bin', 'sbin', 'bin'];

export const normalise = (path: string): string => {
  const out: string[] = [];
  for (const part of path.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
};

// Paths the entrypoint and the command may start, without the leading slash.
// Every word that looks like a program or a path counts: a path the image does
// not have is never matched, so a guess is free.
export function startPaths(config: ContainerConfig | undefined): Set<string> {
  const found = new Set<string>();
  const dir = config?.WorkingDir ?? '';
  for (const arg of [...(config?.Entrypoint ?? []), ...(config?.Cmd ?? [])]) {
    for (const raw of arg.split(/[\s;&|()<>]+/)) {
      const word = raw.replace(/^['"]+|['"]+$/g, '');
      if (!word || word.startsWith('-') || /[$=`*{}]/.test(word)) continue;
      if (word.startsWith('/')) {
        found.add(normalise(word));
      } else if (word.includes('/')) {
        found.add(normalise(`${dir}/${word}`));
      } else if (/^[\w.+-]+$/.test(word)) {
        found.add(normalise(`${dir}/${word}`));
        for (const base of SEARCH) found.add(`${base}/${word}`);
      }
    }
  }
  return found;
}

// ---------------------------------------------------------------------------
// The variables a script reads

// Variables of the shell itself, and the ones every system sets.
const IGNORED = new Set([
  'IFS', 'PWD', 'OLDPWD', 'RANDOM', 'SECONDS', 'LINENO', 'BASH_SOURCE', 'BASH_REMATCH', 'BASH_VERSION', 'BASH', 'PIPESTATUS', 'UID', 'EUID', 'PPID',
  'FUNCNAME', 'HOME', 'PATH', 'USER', 'SHELL', 'TERM', 'LANG', 'HOSTNAME', 'OPTARG', 'OPTIND', 'REPLY', 'SHLVL', 'TMPDIR', 'EOF', 'LC_ALL',
]);

const PATTERNS: RegExp[] = [
  /\$\{?([A-Za-z_][A-Za-z0-9_]*)/g,
  // A name given to a function or a command, such as `file_env 'MYSQL_USER'`.
  /['"]([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)['"]/g,
  /process\.env\.([A-Za-z_]\w*)/g,
  /process\.env\[['"]([A-Za-z_]\w*)['"]\]/g,
  /os\.environ(?:\.get)?[(\[]\s*['"]([A-Za-z_]\w*)['"]/g,
  /(?:os\.getenv|getenv|System\.getenv|Environment\.GetEnvironmentVariable)\(\s*['"]([A-Za-z_]\w*)['"]/g,
  /ENV(?:\.fetch\(|\[)\s*['"]([A-Za-z_]\w*)['"]/g,
];

const LIMIT = 500;

// Names of the environment variables a script or a configuration file mentions.
// A shell variable that is not exported looks the same, so this is the names the
// file talks about, not proof that the environment is what reads them.
export function envReferences(text: string): string[] {
  const names = new Set<string>();
  for (const pattern of PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      const name = match[1];
      // Lower case names are shell variables and function arguments.
      if (name.length < 3 || IGNORED.has(name) || !/[A-Z]/.test(name) || name !== name.toUpperCase()) continue;
      names.add(name);
      if (names.size >= LIMIT) return [...names].sort();
    }
  }
  return [...names].sort();
}

export function diffNames(before: readonly string[], after: readonly string[]): { added: string[]; removed: string[] } {
  const a = new Set(before);
  const b = new Set(after);
  return { added: after.filter((name) => !a.has(name)), removed: before.filter((name) => !b.has(name)) };
}
