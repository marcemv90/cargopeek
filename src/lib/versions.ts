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

// rpm: "[epoch:]version[-release]". `rpmvercmp` compares the version and the
// release as runs of digits and runs of letters, skipping anything else, with "~"
// sorting before everything (even the end) and "^" after the end but before any
// other character.
function rpmSegments(a: string, b: string): number {
  if (a === b) return 0;
  const alnum = (c: string | undefined) => isDigit(c) || isAlpha(c);
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    while (i < a.length && !alnum(a[i]) && a[i] !== '~' && a[i] !== '^') i++;
    while (j < b.length && !alnum(b[j]) && b[j] !== '~' && b[j] !== '^') j++;
    if (a[i] === '~' || b[j] === '~') {
      if (a[i] !== '~') return 1;
      if (b[j] !== '~') return -1;
      i++;
      j++;
      continue;
    }
    if (a[i] === '^' || b[j] === '^') {
      if (i >= a.length) return -1;
      if (j >= b.length) return 1;
      if (a[i] !== '^') return 1;
      if (b[j] !== '^') return -1;
      i++;
      j++;
      continue;
    }
    if (i >= a.length || j >= b.length) break;
    const numeric = isDigit(a[i]);
    const kind = numeric ? isDigit : isAlpha;
    let x = i;
    let y = j;
    while (x < a.length && kind(a[x])) x++;
    while (y < b.length && kind(b[y])) y++;
    // The other side has no run of this kind: a number is newer than a word.
    if (y === j) return numeric ? 1 : -1;
    let p = a.slice(i, x);
    let q = b.slice(j, y);
    if (numeric) {
      p = p.replace(/^0+/, '');
      q = q.replace(/^0+/, '');
      if (p.length !== q.length) return p.length > q.length ? 1 : -1;
    }
    if (p !== q) return p < q ? -1 : 1;
    i = x;
    j = y;
  }
  if (i >= a.length && j >= b.length) return 0;
  return i < a.length ? 1 : -1;
}

function rpmSplit(version: string): { epoch: number; version: string; release: string } {
  const colon = /^(\d+):/.exec(version);
  const rest = colon ? version.slice(colon[0].length) : version;
  const dash = rest.lastIndexOf('-');
  return {
    epoch: colon ? Number(colon[1]) : 0,
    version: dash === -1 ? rest : rest.slice(0, dash),
    release: dash === -1 ? '' : rest.slice(dash + 1),
  };
}

// The epoch first, then the version, then the release when both sides have one:
// an advisory that names no release applies to every release of that version.
export function compareRpm(a: string, b: string): number {
  const x = rpmSplit(a.trim());
  const y = rpmSplit(b.trim());
  if (x.epoch !== y.epoch) return sign(x.epoch - y.epoch);
  return rpmSegments(x.version, y.version) || (x.release && y.release ? rpmSegments(x.release, y.release) : 0);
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

// Maven: the rules of `ComparableVersion` (Maven 3.9), which is what the advisories'
// ranges are written against. A version is a list of numbers and words; "-" starts a
// sub-list, "." and the change between digits and letters separate items. A word
// is ranked "alpha" < "beta" < "milestone" < "rc" < "snapshot" < "" (also "ga",
// "final", "release") < "sp", then any other word, by its letters. Zeros and "" at
// the end of a list mean nothing, so 1.0 equals 1.0.0 and 1.0-ga.
type MavenItem = { t: 'int'; v: bigint } | { t: 'str'; v: string } | { t: 'list'; items: MavenItem[] };

const MAVEN_QUALIFIERS = ['alpha', 'beta', 'milestone', 'rc', 'snapshot', '', 'sp'];
const MAVEN_ALIAS: Record<string, string> = { ga: '', final: '', release: '', cr: 'rc' };
const MAVEN_RELEASE = String(MAVEN_QUALIFIERS.indexOf(''));

function mavenWord(value: string, beforeDigit: boolean): MavenItem {
  // "1.0a1" is alpha 1, "1.0b2" beta 2 and "1.0m3" milestone 3: only one letter, only before a digit.
  const short = beforeDigit && value.length === 1 ? ({ a: 'alpha', b: 'beta', m: 'milestone' } as Record<string, string>)[value] : undefined;
  const word = short ?? value;
  return { t: 'str', v: MAVEN_ALIAS[word] ?? word };
}

// Known words rank by position; an unknown one ranks after all of them, by its letters.
const mavenRank = (word: string): string => {
  const at = MAVEN_QUALIFIERS.indexOf(word);
  return at === -1 ? `${MAVEN_QUALIFIERS.length}-${word}` : String(at);
};

const mavenIsNull = (item: MavenItem): boolean => (item.t === 'int' ? item.v === 0n : item.t === 'str' ? mavenRank(item.v) === MAVEN_RELEASE : item.items.length === 0);

function mavenParse(version: string): MavenItem {
  const text = version.toLowerCase();
  const root: MavenItem & { t: 'list' } = { t: 'list', items: [] };
  const lists: (MavenItem & { t: 'list' })[] = [root];
  let list = root;
  const nest = () => {
    const inner: MavenItem & { t: 'list' } = { t: 'list', items: [] };
    list.items.push(inner);
    lists.push(inner);
    list = inner;
  };
  const item = (digits: boolean, token: string): MavenItem => (digits ? { t: 'int', v: BigInt(token) } : mavenWord(token, false));
  let digits = false;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '.' || c === '-') {
      list.items.push(i === start ? { t: 'int', v: 0n } : item(digits, text.slice(start, i)));
      start = i + 1;
      if (c === '-') nest();
    } else if (isDigit(c)) {
      if (!digits && i > start) {
        // 1.0.0.x1 < 1.0.0-x2: a word before a number starts a sub-list.
        if (list.items.length) nest();
        list.items.push(mavenWord(text.slice(start, i), true));
        start = i;
        nest();
      }
      digits = true;
    } else {
      if (digits && i > start) {
        list.items.push({ t: 'int', v: BigInt(text.slice(start, i)) });
        start = i;
        nest();
      }
      digits = false;
    }
  }
  if (text.length > start) {
    if (!digits && list.items.length) nest();
    list.items.push(item(digits, text.slice(start)));
  }
  // The deepest list first: trailing nothings go, and a list that is nothing goes with them.
  for (const inner of lists.reverse()) {
    for (let i = inner.items.length - 1; i >= 0; i--) {
      if (mavenIsNull(inner.items[i])) inner.items.splice(i, 1);
      else if (inner.items[i].t !== 'list') break;
    }
  }
  return root;
}

const cmpText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

// `other` is null when the other side has run out of items.
function mavenCompare(a: MavenItem, other: MavenItem | null): number {
  if (a.t === 'int') {
    if (!other) return a.v === 0n ? 0 : 1;
    return other.t === 'int' ? (a.v < other.v ? -1 : a.v > other.v ? 1 : 0) : 1;
  }
  if (a.t === 'str') {
    if (!other) return cmpText(mavenRank(a.v), MAVEN_RELEASE);
    if (other.t === 'str') return cmpText(mavenRank(a.v), mavenRank(other.v));
    return -1;
  }
  if (!other) {
    for (const inner of a.items) {
      const result = mavenCompare(inner, null);
      if (result) return result;
    }
    return 0;
  }
  if (other.t === 'int') return -1;
  if (other.t === 'str') return 1;
  for (let i = 0; i < Math.max(a.items.length, other.items.length); i++) {
    const left = a.items[i] ?? null;
    const right = other.items[i] ?? null;
    const result = left === null ? (right === null ? 0 : -mavenCompare(right, null)) : mavenCompare(left, right);
    if (result) return result;
  }
  return 0;
}

export const compareMaven = (a: string, b: string): number => mavenCompare(mavenParse(a.trim()), mavenParse(b.trim()));

// RubyGems: numbers and words, "1.2.3.rc1". A word before the end makes a
// pre-release, so it sorts below the number that a shorter version has in its place.
export function compareGem(a: string, b: string): number {
  const x = a.trim().toLowerCase().match(/\d+|[a-z]+/g) ?? [];
  const y = b.trim().toLowerCase().match(/\d+|[a-z]+/g) ?? [];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const p = x[i] ?? '0';
    const q = y[i] ?? '0';
    if (p === q) continue;
    const numeric = isDigit(p[0]);
    if (numeric !== isDigit(q[0])) return numeric ? 1 : -1;
    const diff = numeric ? Number(p) - Number(q) : cmpText(p, q);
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
    case 'AlmaLinux':
    case 'Rocky Linux':
    case 'Azure Linux':
    case 'Red Hat':
    case 'SUSE':
    case 'openSUSE':
    case 'Mageia':
    case 'openEuler':
      return compareRpm(a, b);
    case 'PyPI':
      return comparePep440(a, b);
    case 'npm':
    case 'Go':
    case 'crates.io':
    // Composer and NuGet write semver, NuGet with a fourth number at times.
    case 'Packagist':
    case 'NuGet':
    // Bitnami writes the upstream release of what it packages: Tomcat's are semver.
    case 'Bitnami':
      return compareSemver(a, b);
    case 'Maven':
      return compareMaven(a, b);
    case 'RubyGems':
      return compareGem(a, b);
    default:
      return compareLoose(a, b);
  }
}
