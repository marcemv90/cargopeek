// Sorting and filtering for long tag lists.
export type TagKind = 'alias' | 'version' | 'hash';

export interface TagInfo {
  name: string;
  kind: TagKind;
  // Numbers at the start of a version tag: "1.27.3-alpine" -> [1, 27, 3].
  version: number[];
  // What follows the version: "alpine" in "1.27.3-alpine". Empty for plain tags.
  variant: string;
}

export type SortMode = 'newest' | 'az' | 'za';

// Tags made by machines: commit ids and digests ("amd64-3f9c...", 32 or more
// hex digits), and signatures, attestations and SBOMs stored as tags (cosign
// and similar). Some images have thousands of them next to a handful of real tags.
const HASH = /(^|[-_.])[a-f0-9]{32,}($|[-_.])|\.(sig|att|sbom)$/;
const VERSION = /^v?(\d+(?:\.\d+)*)(?:[-_.+](.*))?$/;

export function classifyTag(name: string): TagInfo {
  if (HASH.test(name)) return { name, kind: 'hash', version: [], variant: '' };
  const match = VERSION.exec(name);
  if (match) return { name, kind: 'version', version: match[1].split('.').map(Number), variant: match[2] ?? '' };
  return { name, kind: 'alias', version: [], variant: name.includes('-') ? name.slice(name.indexOf('-') + 1) : '' };
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

// Higher first. A missing component counts as higher, so "1.27" sits above
// "1.27.3": the rolling tag comes before the releases it points to.
function compareVersions(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? Infinity;
    const y = b[i] ?? Infinity;
    if (x !== y) return y > x ? 1 : -1;
  }
  return 0;
}

export function sortTags(tags: TagInfo[], mode: SortMode): TagInfo[] {
  const copy = [...tags];
  if (mode === 'az') return copy.sort((a, b) => collator.compare(a.name, b.name));
  if (mode === 'za') return copy.sort((a, b) => collator.compare(b.name, a.name));
  const rank = (t: TagInfo) => (t.name === 'latest' ? 0 : t.kind === 'alias' ? 1 : 2);
  return copy.sort((a, b) => rank(a) - rank(b)
    || (a.kind === 'version' && b.kind === 'version' ? compareVersions(a.version, b.version) : 0)
    || Number(a.variant !== '') - Number(b.variant !== '')
    || collator.compare(a.name, b.name));
}

// CPU architectures keep their digits ("arm64"); other words lose any version
// after the letters, so "alpine3.20" counts as "alpine".
const ARCH = /^(amd64|arm64|armv\d|arm|386|i386|ppc64le|s390x|riscv64|mips64le|loong64)$/;

const words = (variant: string): string[] =>
  variant.split('-').map((w) => (ARCH.test(w.toLowerCase()) ? w.toLowerCase() : /^[a-z]+/i.exec(w)?.[0].toLowerCase())).filter((w): w is string => !!w);

export interface Variant {
  name: string;
  count: number;
}

// The most common variant words, for filter buttons.
export function commonVariants(tags: TagInfo[], limit = 8, minCount = 3): Variant[] {
  const counts = new Map<string, number>();
  for (const tag of tags) {
    for (const word of new Set(words(tag.variant))) counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  return [...counts]
    .filter(([, count]) => count >= minCount)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([name, count]) => ({ name, count }));
}

export interface TagFilter {
  text: string;
  // '' for all tags, 'plain' for tags without a variant, otherwise a variant word.
  variant: string;
  showHashes: boolean;
}

export function filterTags(tags: TagInfo[], { text, variant, showHashes }: TagFilter): TagInfo[] {
  const needle = text.trim().toLowerCase();
  return tags.filter((tag) => {
    if (tag.kind === 'hash' && !showHashes) return false;
    if (needle && !tag.name.toLowerCase().includes(needle)) return false;
    if (variant === 'plain') return tag.variant === '';
    if (variant) return words(tag.variant).includes(variant);
    return true;
  });
}
