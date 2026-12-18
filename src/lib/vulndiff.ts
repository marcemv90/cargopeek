// What moving from one tag to another does to the known vulnerabilities: which ones the
// new image no longer has, which ones it has and the old one did not, and which stay.
// Two images are the same finding when they have the same vulnerability in the same
// package, whatever version of it: a package that was upgraded and is still affected
// is a finding that stays.
import type { Finding } from './findings';
import { rank } from './severity';
import type { Severity } from './severity';

export type VulnStatus = 'new' | 'fixed' | 'unchanged';

export interface VulnChange {
  key: string;
  status: VulnStatus;
  // The finding in each image, null where the image does not have it.
  before: Finding | null;
  after: Finding | null;
}

const keyOf = (f: Finding): string => `${f.id}\0${f.component.ecosystem}\0${f.component.name}`;

const ORDER: Record<VulnStatus, number> = { new: 0, fixed: 1, unchanged: 2 };

// `before` and `after` come sorted newest first (see `sortFindings`), and so does the
// result inside each status.
export function diffFindings(before: readonly Finding[], after: readonly Finding[]): VulnChange[] {
  const left = new Map<string, Finding>();
  for (const finding of before) if (!left.has(keyOf(finding))) left.set(keyOf(finding), finding);
  const out: VulnChange[] = [];
  const seen = new Set<string>();
  for (const finding of after) {
    const key = keyOf(finding);
    if (seen.has(key)) continue;
    seen.add(key);
    const old = left.get(key) ?? null;
    out.push({ key, status: old ? 'unchanged' : 'new', before: old, after: finding });
  }
  for (const [key, finding] of left) if (!seen.has(key)) out.push({ key, status: 'fixed', before: finding, after: null });
  return out.map((change, i) => ({ change, i })).sort((a, b) => ORDER[a.change.status] - ORDER[b.change.status] || a.i - b.i).map(({ change }) => change);
}

// The worst severity among the vulnerabilities the new image brings, or null when it brings
// none or none is rated.
export function worstNew(changes: readonly VulnChange[]): Severity | null {
  let worst: Severity | null = null;
  for (const change of changes) {
    const level = change.status === 'new' ? change.after?.rating?.level ?? null : null;
    if (level && rank(level) > rank(worst)) worst = level;
  }
  return worst;
}

export function countChanges(changes: readonly VulnChange[]): Record<VulnStatus, number> {
  const counts: Record<VulnStatus, number> = { new: 0, fixed: 0, unchanged: 0 };
  for (const change of changes) counts[change.status]++;
  return counts;
}
