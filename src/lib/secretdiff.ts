// What moving from one tag to another does to the credentials an image carries. A
// finding is the same in both images when it is the same kind of secret in the same
// place (the same variable, the same file, the same build instruction) with the same
// masked sample: the position of a line is not part of it, since a file that grew
// above it moves it. Findings never hold the value of a secret, so neither does this.
import type { Finding } from './secrets';

export type SecretStatus = 'new' | 'gone' | 'same';

export interface SecretChange {
  key: string;
  status: SecretStatus;
  // The finding to show: the new image's where it has one.
  finding: Finding;
  before: Finding | null;
  after: Finding | null;
}

const keyOf = (f: Finding): string => [f.source, f.rule, f.name ?? '', f.path ?? '', f.snippet].join('\0');

const ORDER: Record<SecretStatus, number> = { new: 0, gone: 1, same: 2 };

// Both lists come sorted by severity, and the order is kept inside each status.
export function diffSecrets(before: readonly Finding[], after: readonly Finding[]): SecretChange[] {
  const left = new Map<string, Finding>();
  for (const finding of before) if (!left.has(keyOf(finding))) left.set(keyOf(finding), finding);
  const out: SecretChange[] = [];
  const seen = new Set<string>();
  for (const finding of after) {
    const key = keyOf(finding);
    if (seen.has(key)) continue;
    seen.add(key);
    const old = left.get(key) ?? null;
    out.push({ key, status: old ? 'same' : 'new', finding, before: old, after: finding });
  }
  for (const [key, finding] of left) if (!seen.has(key)) out.push({ key, status: 'gone', finding, before: finding, after: null });
  return out.map((change, i) => ({ change, i })).sort((a, b) => ORDER[a.change.status] - ORDER[b.change.status] || a.i - b.i).map(({ change }) => change);
}

export function countSecrets(changes: readonly SecretChange[]): Record<SecretStatus, number> {
  const counts: Record<SecretStatus, number> = { new: 0, gone: 0, same: 0 };
  for (const change of changes) counts[change.status]++;
  return counts;
}
