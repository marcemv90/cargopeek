// Version ordering for the ecosystems we can read packages from. Used to pick
// which fixed version of an advisory applies to the installed one. Every
// comparison is total: a version that does not follow its ecosystem's rules
// still compares, by its numbers and words.

const isDigit = (c: string | undefined) => c !== undefined && c >= '0' && c <= '9';
const isAlpha = (c: string | undefined) => c !== undefined && /[A-Za-z]/.test(c);
const sign = (n: number) => (n < 0 ? -1 : n > 0 ? 1 : 0);

// Debian policy: "[epoch:]upstream[-revision]". Letters sort before other
// symbols, "~" before everything, even the end of the string.
function debOrder(c: string | undefined): number {
  if (c === undefined || isDigit(c)) return 0;
  if (isAlpha(c)) return c.charCodeAt(0);
  if (c === '~') return -1;
  return c.charCodeAt(0) + 256;
}

function debPart(a: string, b: string): number {
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    let first = 0;
    while ((i < a.length && !isDigit(a[i])) || (j < b.length && !isDigit(b[j]))) {
      const diff = debOrder(a[i]) - debOrder(b[j]);
      if (diff) return sign(diff);
      i++;
      j++;
    }
    while (a[i] === '0') i++;
    while (b[j] === '0') j++;
    while (isDigit(a[i]) && isDigit(b[j])) {
      if (!first) first = a.charCodeAt(i) - b.charCodeAt(j);
      i++;
      j++;
    }
    if (isDigit(a[i])) return 1;
    if (isDigit(b[j])) return -1;
    if (first) return sign(first);
  }
  return 0;
}

function debSplit(version: string): { epoch: number; upstream: string; revision: string } {
  const colon = /^(\d+):/.exec(version);
  const rest = colon ? version.slice(colon[0].length) : version;
  const dash = rest.lastIndexOf('-');
  return {
    epoch: colon ? Number(colon[1]) : 0,
    upstream: dash === -1 ? rest : rest.slice(0, dash),
    revision: dash === -1 ? '' : rest.slice(dash + 1),
  };
}

export function compareDeb(a: string, b: string): number {
  const x = debSplit(a.trim());
  const y = debSplit(b.trim());
  return sign(x.epoch - y.epoch) || debPart(x.upstream, y.upstream) || debPart(x.revision, y.revision);
}

// Alpine: "1.2.3b_rc2-r4". Numbers, an optional letter, suffixes in a fixed
// order, then the package revision.
const APK_SUFFIX = ['alpha', 'beta', 'pre', 'rc', '', 'cvs', 'svn', 'git', 'hg', 'p'];

interface ApkVersion {
  numbers: number[];
  letter: string;
  suffixes: { rank: number; number: number }[];
  revision: number;
}

function apkParse(version: string): ApkVersion {
  const match = /^(\d+(?:\.\d+)*)([a-z]?)((?:_(?:alpha|beta|pre|rc|cvs|svn|git|hg|p)\d*)*)(?:-r(\d+))?/.exec(version.trim());
  if (!match) return { numbers: [], letter: '', suffixes: [], revision: 0 };
  return {
    numbers: match[1].split('.').map(Number),
    letter: match[2],
    suffixes: [...match[3].matchAll(/_([a-z]+)(\d*)/g)].map((m) => ({ rank: APK_SUFFIX.indexOf(m[1]), number: Number(m[2] || 0) })),
    revision: Number(match[4] || 0),
  };
}

export function compareApk(a: string, b: string): number {
  const x = apkParse(a);
  const y = apkParse(b);
  if (!x.numbers.length || !y.numbers.length) return compareLoose(a, b);
  for (let i = 0; i < Math.max(x.numbers.length, y.numbers.length); i++) {
    const diff = (x.numbers[i] ?? -1) - (y.numbers[i] ?? -1);
    if (diff) return sign(diff);
  }
  if (x.letter !== y.letter) return x.letter < y.letter ? -1 : 1;
  const none = APK_SUFFIX.indexOf('');
  for (let i = 0; i < Math.max(x.suffixes.length, y.suffixes.length); i++) {
    // A missing suffix ranks like the plain release, between "rc" and "cvs".
    const s = x.suffixes[i] ?? { rank: none, number: 0 };
    const t = y.suffixes[i] ?? { rank: none, number: 0 };
    const diff = s.rank - t.rank || s.number - t.number;
    if (diff) return sign(diff);
  }
  return sign(x.revision - y.revision);
}

// semver, as npm and most Go and Rust projects write it.
function semverParse(version: string): { core: number[]; pre: string[] } {
  const [main, ...rest] = version.trim().replace(/^[v=]+/, '').split('+')[0].split('-');
  return {
    core: main.split('.').map((part) => Number.parseInt(part, 10) || 0),
    pre: rest.length ? rest.join('-').split('.') : [],
  };
}

export function compareSemver(a: string, b: string): number {
  const x = semverParse(a);
  const y = semverParse(b);
  for (let i = 0; i < Math.max(x.core.length, y.core.length, 3); i++) {
    const diff = (x.core[i] ?? 0) - (y.core[i] ?? 0);
    if (diff) return sign(diff);
  }
  // A release is newer than any of its pre-releases.
  if (!x.pre.length || !y.pre.length) return sign(y.pre.length - x.pre.length);
  for (let i = 0; i < Math.min(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === q) continue;
    const numeric = /^\d+$/.test(p);
    if (numeric !== /^\d+$/.test(q)) return numeric ? -1 : 1;
    return numeric ? sign(Number(p) - Number(q)) : p < q ? -1 : 1;
  }
  return sign(x.pre.length - y.pre.length);
}

// PEP 440: "1!2.0.post1", "1.0rc1", "2.0.dev3", "1.0+local".
const PEP440 = /^v?(?:(\d+)!)?(\d+(?:\.\d+)*)[-_.]?(?:(a|b|c|rc|alpha|beta|pre|preview)[-_.]?(\d*))?(?:-(\d+)|[-_.]?(?:post|rev|r)[-_.]?(\d*))?(?:[-_.]?dev[-_.]?(\d*))?(?:\+([a-z0-9]+(?:[-_.][a-z0-9]+)*))?$/;

interface Pep440 {
  epoch: number;
  release: number[];
  pre: [number, number] | null;
  post: number | null;
  dev: number | null;
  local: string[];
}

function pepParse(version: string): Pep440 | null {
  const m = PEP440.exec(version.trim().toLowerCase());
  if (!m) return null;
  const phase = m[3] === undefined ? null : { a: 0, alpha: 0, b: 1, beta: 1, c: 2, rc: 2, pre: 2, preview: 2 }[m[3]]!;
  return {
    epoch: Number(m[1] ?? 0),
    release: m[2].split('.').map(Number),
    pre: phase === null ? null : [phase, Number(m[4] || 0)],
    post: m[5] !== undefined ? Number(m[5]) : m[6] !== undefined ? Number(m[6] || 0) : null,
    dev: m[7] === undefined ? null : Number(m[7] || 0),
    local: m[8] ? m[8].split(/[-_.]/) : [],
  };
}

export function comparePep440(a: string, b: string): number {
  const x = pepParse(a);
  const y = pepParse(b);
  if (!x || !y) return compareLoose(a, b);
  if (x.epoch !== y.epoch) return sign(x.epoch - y.epoch);
  for (let i = 0; i < Math.max(x.release.length, y.release.length); i++) {
    const diff = (x.release[i] ?? 0) - (y.release[i] ?? 0);
    if (diff) return sign(diff);
  }
  // 1.0.dev1 < 1.0a1 < 1.0 < 1.0.post1. A dev release of a final version
  // sorts before its pre-releases.
  const key = (v: Pep440): number[] => [
    v.pre === null && v.post === null && v.dev !== null ? -1 : v.pre === null ? 1 : 0,
    ...(v.pre ?? [0, 0]),
    v.post === null ? -1 : v.post,
    v.dev === null ? Infinity : v.dev,
  ];
  const p = key(x);
  const q = key(y);
  for (let i = 0; i < p.length; i++) {
    if (p[i] !== q[i]) return p[i] < q[i] ? -1 : 1;
  }
  // A local version ("+ubuntu1") is newer than the same without one.
  if (!x.local.length || !y.local.length) return sign(x.local.length - y.local.length);
  for (let i = 0; i < Math.min(x.local.length, y.local.length); i++) {
    const s = x.local[i];
    const t = y.local[i];
    if (s === t) continue;
    const numeric = /^\d+$/.test(s);
    if (numeric !== /^\d+$/.test(t)) return numeric ? 1 : -1;
    return numeric ? sign(Number(s) - Number(t)) : s < t ? -1 : 1;
  }
  return sign(x.local.length - y.local.length);
}

// Numbers and words, left to right. For versions no ecosystem rule fits.
export function compareLoose(a: string, b: string): number {
  const x = a.match(/\d+|[A-Za-z]+/g) ?? [];
  const y = b.match(/\d+|[A-Za-z]+/g) ?? [];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const p = x[i];
    const q = y[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    const numeric = isDigit(p[0]);
    if (numeric !== isDigit(q[0])) return numeric ? 1 : -1;
    const diff = numeric ? Number(p) - Number(q) : p < q ? -1 : p > q ? 1 : 0;
    if (diff) return sign(diff);
  }
  return 0;
}

// The comparison that goes with an OSV ecosystem name.
export function compareVersions(ecosystem: string, a: string, b: string): number {
  const family = ecosystem.split(':')[0];
  switch (family) {
    case 'Debian':
    case 'Ubuntu':
      return compareDeb(a, b);
    case 'Alpine':
    case 'Wolfi':
    case 'Chainguard':
      return compareApk(a, b);
    case 'PyPI':
      return comparePep440(a, b);
    case 'npm':
    case 'Go':
    case 'crates.io':
      return compareSemver(a, b);
    default:
      return compareLoose(a, b);
  }
}
