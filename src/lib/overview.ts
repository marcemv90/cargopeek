// What the overview of one image says: a few facts, and the things worth a look. Pure
// functions over what the other tabs already read (the config, the build steps, the
// merged filesystem, the package list, the findings), so nothing here asks for more.
//
// An observation is a thing to look at, not a verdict: each one says what it saw and
// where to see more. None of them is made up from a guess about the image: the
// user, the tag, the ports, the date, the package names, the paths of a cache and the
// text of the build commands are read as they are.
import type { DirNode } from './fs';
import { findNode } from './fs';
import { formatSize } from './image';
import type { ContainerConfig, ImageConfig, Step } from './image';
import type { Finding } from './findings';
import type { PackageList } from './inventory';
import { plural } from './plural';
import type { ImageRef } from './ref';
import type { Severity as SecretSeverity } from './secrets';
import { countSeverities, SEVERITY_LABEL } from './severity';
import type { Tab } from './viewurl';

export interface Observation {
  id: string;
  severity: 'warning' | 'info';
  title: string;
  detail?: string;
  // The tab where the thing can be seen.
  tab: Tab;
}

// The user an image starts as. Nothing set, root, and uid 0 are the same thing, with or
// without a group after a colon.
export function runsAsRoot(user: string | undefined): boolean {
  const name = (user ?? '').trim().split(':')[0];
  return name === '' || name === 'root' || /^0+$/.test(name);
}

// A tag that moves: the same name can give another image tomorrow. Nothing typed after
// the name means `latest`, and a digest pins the bytes whatever the tag says.
export const isMovingTag = (ref: Pick<ImageRef, 'tag' | 'digest'>): boolean => !ref.digest && (!ref.tag || ref.tag === 'latest');

const DAY = 86_400_000;

// Whole days since the image was built, or null when its date says nothing (none, or the
// epoch that reproducible builds write).
export function ageInDays(created: Date | null, now: Date): number | null {
  if (!created || Number.isNaN(created.getTime()) || created.getFullYear() < 1980) return null;
  return Math.max(0, Math.floor((now.getTime() - created.getTime()) / DAY));
}

// A download piped into a shell: `curl ... | sh`, `wget -O- ... | sudo bash`. It runs
// whatever the server sends at build time, so the build is not repeatable.
// The download starts a command (after a `;`, `&`, `(` or `{`, or at the start), so the words in an `echo` do not count.
const PIPED = /(?:^|[;&({]|\b(?:then|do|else)\b)\s*(?:sudo\s+(?:-\S+\s+)*)?(?:curl|wget)\b[^|;&\n]*\|\s*(?:sudo\s+(?:-\S+\s+)*)?(?:ba|da|z|k)?sh\b/;

// The numbers of the build steps that run one.
export const pipedDownloads = (steps: readonly Step[]): number[] =>
  steps.filter((s) => s.op === 'RUN' && PIPED.test(s.args)).map((s) => s.number);

// Directories the package managers and tools fill while they work, and that are of no use
// once the image is built. What is left in the final filesystem adds to every pull.
const CACHES: readonly [path: string, name: string][] = [
  ['var/lib/apt/lists', 'apt package lists'],
  ['var/cache/apt', 'apt cache'],
  ['var/cache/apk', 'apk cache'],
  ['var/cache/yum', 'yum cache'],
  ['var/cache/dnf', 'dnf cache'],
  ['var/cache/zypp', 'zypper cache'],
  ['root/.cache', 'caches of the root user (pip, Go, npm...)'],
  ['root/.npm', 'npm cache'],
];
const CACHE_MIN = 512 * 1024;

export function packageCaches(tree: DirNode | null): { path: string; name: string; size: number }[] {
  if (!tree) return [];
  return CACHES.flatMap(([path, name]) => {
    const node = findNode(tree, path);
    return node && node.size >= CACHE_MIN ? [{ path, name, size: node.size }] : [];
  });
}

// Compilers and build tools in the system packages. They belong to a build stage, not
// to the image that runs the program.
const TOOLS = new Set(['gcc', 'g++', 'cpp', 'make', 'cmake', 'build-essential', 'build-base', 'autoconf', 'automake', 'libtool']);

export function buildTools(packages: PackageList | null): string[] {
  if (!packages) return [];
  const found = new Set<string>();
  for (const pkg of packages.packages) {
    if (pkg.kind !== 'deb' && pkg.kind !== 'apk' && pkg.kind !== 'rpm') continue;
    // gcc-12, g++-12: the compiler of a release.
    const name = pkg.name.replace(/-\d+$/, '');
    if (TOOLS.has(name)) found.add(name);
  }
  return [...found].sort();
}

export function countFiles(tree: DirNode | null): { files: number; directories: number } | null {
  if (!tree) return null;
  let files = 0;
  let directories = 0;
  const stack: DirNode[] = [tree];
  for (let node = stack.pop(); node; node = stack.pop()) {
    for (const child of node.children.values()) {
      if (child.type === 'dir') {
        directories++;
        stack.push(child as DirNode);
      } else files++;
    }
  }
  return { files, directories };
}

// The command words of an image as one line each, the way they are typed. Text only.
export function startLines(config: ContainerConfig | undefined): { entrypoint: string | null; cmd: string | null } {
  const join = (list: readonly string[] | null | undefined) => (list?.length ? list.join(' ') : null);
  return { entrypoint: join(config?.Entrypoint), cmd: join(config?.Cmd) };
}

export interface ObservationInput {
  ref: Pick<ImageRef, 'tag' | 'digest'>;
  config: ImageConfig;
  steps: readonly Step[];
  created: Date | null;
  now: Date;
  // What the Secrets tab reports so far, and whether the files have been read.
  secrets: readonly { severity: SecretSeverity }[];
  filesRead: boolean;
  packages: PackageList | null;
  tree: DirNode | null;
  // The findings of the vulnerability scan, once it is done.
  findings: readonly Finding[] | null;
}

// The most pressing first.
const ORDER = ['secrets', 'vulnerabilities', 'ssh', 'age', 'root', 'downloads', 'caches', 'tools', 'healthcheck', 'tag'];

export function observe(input: ObservationInput): Observation[] {
  const { ref, config, steps, created, now, secrets, filesRead, packages, tree, findings } = input;
  const out: Observation[] = [];

  if (secrets.length > 0) {
    const serious = secrets.some((s) => s.severity !== 'low');
    out.push({
      id: 'secrets', severity: serious ? 'warning' : 'info', tab: 'secrets',
      title: `${plural(secrets.length, 'possible secret', 'possible secrets')} in the image${filesRead ? '' : ' so far'}`,
      detail: `The Secrets tab says where each one is, with the value masked.${filesRead ? '' : ' The files are still to be read.'}`,
    });
  }

  if (findings && findings.length > 0) {
    const counts = countSeverities(findings.map((f) => f.rating));
    const fixable = findings.filter((f) => f.fixedIn !== null).length;
    const urgent = counts.critical + counts.high;
    const parts = (['critical', 'high'] as const).filter((level) => counts[level] > 0).map((level) => `${counts[level].toLocaleString()} ${SEVERITY_LABEL[level].toLowerCase()}`);
    out.push({
      id: 'vulnerabilities', severity: urgent > 0 ? 'warning' : 'info', tab: 'vulnerabilities',
      title: urgent > 0 ? `${parts.join(' and ')} ${urgent === 1 ? 'vulnerability' : 'vulnerabilities'}` : `${plural(findings.length, 'known vulnerability', 'known vulnerabilities')}`,
      detail: `${urgent > 0 ? `${plural(findings.length, 'known vulnerability', 'known vulnerabilities')} in all. ` : counts.unrated === findings.length ? 'The advisories do not rate them. ' : 'None is rated critical or high. '}${fixable === 0 ? 'None has a known fix.' : `${fixable.toLocaleString()} of ${findings.length.toLocaleString()} ${fixable === 1 ? 'has' : 'have'} a known fix.`}`,
    });
  }

  if (config.config?.ExposedPorts && Object.keys(config.config.ExposedPorts).some((p) => p === '22' || p === '22/tcp')) {
    out.push({ id: 'ssh', severity: 'warning', tab: 'config', title: 'Exposes port 22 (SSH)', detail: 'A container rarely needs a shell server inside it: docker exec and kubectl exec do the same without another door to defend and keep updated.' });
  }

  const age = ageInDays(created, now);
  if (age !== null && age >= 180) {
    out.push({
      id: 'age', severity: age >= 365 ? 'warning' : 'info', tab: 'layers',
      title: `Built ${age >= 365 ? `${plural(Math.floor(age / 365), 'year', 'years')}` : `${plural(Math.floor(age / 30), 'month', 'months')}`} ago`,
      detail: 'Packages are not updated inside an image that is not rebuilt, so the fixes released since are not in it.',
    });
  }

  if (runsAsRoot(config.config?.User)) {
    out.push({
      id: 'root', severity: 'warning', tab: 'config', title: 'Starts as root',
      detail: config.config?.User ? 'The image sets root as its user. A program that is compromised then has root inside the container.' : 'The image sets no user, so its process starts as root. A program that is compromised then has root inside the container. A USER step, or the user set when the container runs, avoids it.',
    });
  }

  const piped = pipedDownloads(steps);
  if (piped.length > 0) {
    out.push({
      id: 'downloads', severity: 'info', tab: 'layers',
      title: `${piped.length === 1 ? 'A build step runs' : `${piped.length} build steps run`} a script it downloads`,
      detail: `${piped.length === 1 ? 'Step' : 'Steps'} ${piped.join(', ')} pipe${piped.length === 1 ? 's' : ''} curl or wget into a shell. What it runs is whatever the server sends that day, so the build cannot be repeated or checked.`,
    });
  }

  const caches = packageCaches(tree);
  if (caches.length > 0) {
    const total = caches.reduce((sum, c) => sum + c.size, 0);
    out.push({
      id: 'caches', severity: 'info', tab: 'files',
      title: `${formatSize(total)} of caches left in the image`,
      detail: `${caches.map((c) => `${c.name} (/${c.path}, ${formatSize(c.size)})`).join('; ')}. A cache removed in a later step still travels in the layer that wrote it: clean it in the same RUN step.`,
    });
  }

  const tools = buildTools(packages);
  if (tools.length > 0) {
    out.push({
      id: 'tools', severity: 'info', tab: 'packages',
      title: 'Build tools are installed',
      detail: `${tools.join(', ')}. They are only needed to build, and a multi-stage build keeps them out of the image that runs the program.`,
    });
  }

  const check = config.config?.Healthcheck;
  if (!check?.Test?.length || check.Test[0] === 'NONE') {
    out.push({ id: 'healthcheck', severity: 'info', tab: 'config', title: 'No healthcheck', detail: 'Docker cannot tell a container that is running from one that works. A platform can still check from outside (a Kubernetes probe, for example).' });
  }

  if (isMovingTag(ref)) {
    out.push({ id: 'tag', severity: 'info', tab: 'layers', title: 'Opened by a tag that moves', detail: 'latest is whatever was pushed last, so the same name gives another image tomorrow. Use a version tag, or the digest (the pin button next to the pull command).' });
  }

  const rank = (o: Observation) => (o.severity === 'warning' ? 0 : 100) + ORDER.indexOf(o.id);
  return out.sort((a, b) => rank(a) - rank(b));
}
