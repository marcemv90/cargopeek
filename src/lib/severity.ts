// How serious an advisory says a vulnerability is. OSV records carry it in several
// places, depending on who wrote them: a CVSS vector (GitHub advisories, Ubuntu),
// a word in `database_specific.severity` (GitHub), a word in the `severity` list
// (Ubuntu) or an urgency in the `affected` entries (Debian). Many records carry
// none, and then the finding is unrated: nothing is made up for it.
//
// Everything here reads untrusted data and returns plain values: a level from a
// fixed set, a number, and a source name that is one of ours.

export type Severity = 'critical' | 'high' | 'medium' | 'low';

export const SEVERITIES: readonly Severity[] = ['critical', 'high', 'medium', 'low'];

export const SEVERITY_LABEL: Record<Severity, string> = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' };

export interface Rating {
  level: Severity;
  // The CVSS base score when a vector gave one, else null.
  score: number | null;
  // Where the rating comes from: always one of our own names.
  source: string;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

// 0 is the lowest rank, so a sort by `rank` descending puts the worst first.
export const rank = (level: Severity | null): number => (level === null ? -1 : SEVERITIES.length - 1 - SEVERITIES.indexOf(level));

export function levelOfScore(score: number): Severity | null {
  if (!(score > 0)) return null;
  return score >= 9 ? 'critical' : score >= 7 ? 'high' : score >= 4 ? 'medium' : 'low';
}

// CVSS 2.0 has no critical band: NVD calls 7.0 and above high.
const levelOfScoreV2 = (score: number): Severity | null => (!(score > 0) ? null : score >= 7 ? 'high' : score >= 4 ? 'medium' : 'low');

// The words advisories use. "Important" and "moderate" are Red Hat's and GitHub's.
// Debian's "unimportant" and Ubuntu's "negligible" are the bottom of their scales.
// Anything else ("not yet assigned", "end-of-life", "unknown") says nothing.
export function levelOfWord(word: string): Severity | null {
  switch (word.trim().toLowerCase()) {
    case 'critical': return 'critical';
    case 'high': case 'important': return 'high';
    case 'medium': case 'moderate': return 'medium';
    case 'low': case 'minor': case 'negligible': case 'unimportant': return 'low';
    default: return null;
  }
}

// CVSS rounds up to one decimal, in a way that does not depend on floating point
// noise (the Roundup function of the 3.1 specification).
function roundUp(value: number): number {
  const whole = Math.round(value * 100000);
  return whole % 10000 === 0 ? whole / 100000 : (Math.floor(whole / 10000) + 1) / 10;
}

function metrics(vector: string): Map<string, string> | null {
  const out = new Map<string, string>();
  for (const part of vector.split('/')) {
    const [key, value] = part.split(':');
    if (!key || value === undefined || out.has(key)) return null;
    out.set(key, value);
  }
  return out;
}

// The base score of a CVSS 3.0 or 3.1 vector, or null when it is not one or lacks a base metric.
// Temporal and environmental metrics are ignored: the base score is what advisories publish.
export function cvss3(vector: string): number | null {
  if (!/^CVSS:3\.[01]\//.test(vector)) return null;
  const m = metrics(vector.slice(9));
  if (!m) return null;
  const pick = (key: string, table: Record<string, number>): number | undefined => table[m.get(key) ?? ''];
  const scopeChanged = m.get('S') === 'C';
  if (m.get('S') !== 'C' && m.get('S') !== 'U') return null;
  const av = pick('AV', { N: 0.85, A: 0.62, L: 0.55, P: 0.2 });
  const ac = pick('AC', { L: 0.77, H: 0.44 });
  const pr = pick('PR', scopeChanged ? { N: 0.85, L: 0.68, H: 0.5 } : { N: 0.85, L: 0.62, H: 0.27 });
  const ui = pick('UI', { N: 0.85, R: 0.62 });
  const cia = { H: 0.56, L: 0.22, N: 0 };
  const c = pick('C', cia);
  const i = pick('I', cia);
  const a = pick('A', cia);
  if ([av, ac, pr, ui, c, i, a].some((v) => v === undefined)) return null;
  const iss = 1 - (1 - c!) * (1 - i!) * (1 - a!);
  const impact = scopeChanged ? 7.52 * (iss - 0.029) - 3.25 * (iss - 0.02) ** 15 : 6.42 * iss;
  const exploitability = 8.22 * av! * ac! * pr! * ui!;
  if (impact <= 0) return 0;
  return roundUp(Math.min(scopeChanged ? 1.08 * (impact + exploitability) : impact + exploitability, 10));
}

// The base score of a CVSS 2.0 vector ("AV:N/AC:L/Au:N/C:P/I:P/A:P").
export function cvss2(vector: string): number | null {
  const m = metrics(vector.replace(/^\(|\)$/g, ''));
  if (!m || m.has('CVSS')) return null;
  const pick = (key: string, table: Record<string, number>): number | undefined => table[m.get(key) ?? ''];
  const av = pick('AV', { L: 0.395, A: 0.646, N: 1 });
  const ac = pick('AC', { H: 0.35, M: 0.61, L: 0.71 });
  const au = pick('Au', { M: 0.45, S: 0.56, N: 0.704 });
  const cia = { N: 0, P: 0.275, C: 0.66 };
  const c = pick('C', cia);
  const i = pick('I', cia);
  const a = pick('A', cia);
  if ([av, ac, au, c, i, a].some((v) => v === undefined)) return null;
  const impact = 10.41 * (1 - (1 - c!) * (1 - i!) * (1 - a!));
  const exploitability = 20 * av! * ac! * au!;
  const f = impact === 0 ? 0 : 1.176;
  return Math.round(((0.6 * impact + 0.4 * exploitability - 1.5) * f) * 10) / 10;
}

// What one `severity` entry ({ type, score }) says.
function fromEntry(entry: unknown): Rating | null {
  if (!isObject(entry) || typeof entry.type !== 'string' || typeof entry.score !== 'string') return null;
  const text = entry.score.trim().slice(0, 200);
  // A bare number is a score some records give instead of the vector.
  const bare = /^(\d{1,2}(?:\.\d)?)$/.exec(text);
  if (entry.type === 'CVSS_V3') {
    const score = bare ? Number(bare[1]) : cvss3(text);
    const level = score === null ? null : levelOfScore(score);
    return level && score !== null && score <= 10 ? { level, score, source: `CVSS ${/^CVSS:(3\.[01])/.exec(text)?.[1] ?? '3'}` } : null;
  }
  if (entry.type === 'CVSS_V2') {
    const score = bare ? Number(bare[1]) : cvss2(text);
    const level = score === null || score > 10 ? null : levelOfScoreV2(score);
    return level ? { level, score, source: 'CVSS 2.0' } : null;
  }
  // CVSS 4.0 needs lookup tables that are not worth carrying here: records that have
  // only a 4.0 vector are rated through their other fields, or left unrated.
  if (entry.type === 'Ubuntu') {
    const level = levelOfWord(text);
    return level ? { level, score: null, source: 'Ubuntu' } : null;
  }
  return null;
}

const better = (a: Rating | null, b: Rating | null): Rating | null => {
  if (!a || !b) return a ?? b;
  return rank(b.level) > rank(a.level) || (rank(b.level) === rank(a.level) && (b.score ?? -1) > (a.score ?? -1)) ? b : a;
};

// The worst rating among several (null entries are skipped), for a finding made of several records.
export const worst = (ratings: readonly (Rating | null)[]): Rating | null => ratings.reduce<Rating | null>(better, null);

// The rating a raw OSV record carries, or null. An explicit word from the database
// (GitHub's "MODERATE") sets the level; a CVSS vector gives the score, and the level
// when there is no word. Where a record has several, the worst counts.
export function ratingOf(raw: Record<string, unknown>): Rating | null {
  const vectors = list(raw.severity).map(fromEntry);
  const affected = list(raw.affected).filter(isObject);
  for (const entry of affected) vectors.push(...list(entry.severity).map(fromEntry));
  const scored = worst(vectors);

  const words: Rating[] = [];
  const word = (value: unknown, source: string) => {
    const level = typeof value === 'string' ? levelOfWord(value) : null;
    if (level) words.push({ level, score: null, source });
  };
  if (isObject(raw.database_specific)) word(raw.database_specific.severity, 'Advisory database');
  if (isObject(raw.ecosystem_specific)) {
    word(raw.ecosystem_specific.severity, 'Advisory database');
    word(raw.ecosystem_specific.urgency, 'Debian urgency');
  }
  for (const entry of affected) {
    if (isObject(entry.database_specific)) word(entry.database_specific.severity, 'Advisory database');
    if (isObject(entry.ecosystem_specific)) {
      word(entry.ecosystem_specific.severity, 'Advisory database');
      word(entry.ecosystem_specific.urgency, 'Debian urgency');
    }
  }
  const named = worst(words);
  if (!named) return scored;
  // The word is the level, and a vector that agrees with it adds its score.
  return scored && scored.level === named.level ? { ...named, score: scored.score, source: scored.source } : named;
}

// Counts per level, for the summary lines. `unrated` are the findings with no rating.
export interface SeverityCounts extends Record<Severity, number> { unrated: number }

export function countSeverities(ratings: readonly (Rating | null)[]): SeverityCounts {
  const counts: SeverityCounts = { critical: 0, high: 0, medium: 0, low: 0, unrated: 0 };
  for (const rating of ratings) counts[rating ? rating.level : 'unrated']++;
  return counts;
}

// "9.8 (CVSS 3.1)" or "High, from the advisory database": for a tooltip.
export const describeRating = (rating: Rating | null): string => {
  if (!rating) return 'The advisories for this vulnerability carry no severity rating';
  const where = rating.score === null ? `from ${rating.source}` : `${rating.score.toFixed(1)}, ${rating.source}`;
  return `${SEVERITY_LABEL[rating.level]} (${where})`;
};
