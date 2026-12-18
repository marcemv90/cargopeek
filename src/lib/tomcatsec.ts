// The list of vulnerabilities that the Apache Tomcat project keeps for each branch
// (the "Apache Tomcat 10.x vulnerabilities" page of its site, whose source is public
// on GitHub). OSV learns of a new Tomcat CVE days after the project publishes it (the
// Bitnami records of November 2026 came 8 days after the CVE), so a scan that asked
// only OSV missed the newest ones. This list is the project's own and is updated the
// day the CVE is made public.
//
// It is read from the browser, like OSV, and nothing about the image goes with the
// request: the address names the branch (`security-10.xml`) and no version, package or
// image. Everything in the file is untrusted text. It is read with patterns that accept
// only what we expect (a CVE id, a version, a rating word) and a title that is cut and
// cleaned of markup, and the result is OSV-shaped records, so the findings, the
// severity, the grouping and the links need nothing new.
import type { Component } from './inventory';
import type { VulnRecord } from './osv';
import type { Severity } from './severity';
import { levelOfWord } from './severity';

export const TOMCAT_LIST = 'https://raw.githubusercontent.com/apache/tomcat-site/master/xdocs';

// Where the rating of a finding from this list says it comes from.
export const TOMCAT_RATING_SOURCE = 'Apache Tomcat security team';

const MAX_BYTES = 2_000_000;
const MAX_TITLE = 160;
const TIMEOUT_MS = 15_000;
const KEEP_MS = 10 * 60_000;

export interface TomcatIssue {
  cve: string;
  title: string;
  // The Tomcat team's own word, Low to Critical, null when the heading has none.
  impact: Severity | null;
  // The release or releases the section says fixed it ("8.5.3 and 8.0.36" has two).
  fixed: string[];
  // Where the flaw is, as the list writes it: from one release to another, ends included.
  affects: { from: string; to: string }[];
}

// "10.1.60", "11.0.0-M20", "9.0.0.M1", "8.0.0.RC1": milestones and release candidates come
// before the release they lead to, and numbers compare as numbers (M10 after M9).
const VERSION = /^(\d{1,3})\.(\d{1,3})\.(\d{1,4})(?:[.-](M|RC)(\d{1,3}))?$/;

interface Parsed { numbers: [number, number, number]; stage: number; stageNumber: number }

function parseVersion(version: string): Parsed | null {
  const m = VERSION.exec(version);
  if (!m) return null;
  return { numbers: [Number(m[1]), Number(m[2]), Number(m[3])], stage: m[4] === 'M' ? 0 : m[4] === 'RC' ? 1 : 2, stageNumber: Number(m[5] ?? 0) };
}

// Negative, zero or positive; null when either is not a Tomcat version.
export function compareTomcat(a: string, b: string): number | null {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x.numbers[i] !== y.numbers[i]) return x.numbers[i] - y.numbers[i];
  return x.stage - y.stage || x.stageNumber - y.stageNumber;
}

// The same release the way semver writes it, for the comparison the findings do.
export const semverOf = (version: string): string => version.replace(/\.(M|RC)(\d+)$/, '-$1$2');

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

// Markup out, the few entities the page uses in, whitespace collapsed.
function plainText(xml: string): string {
  return xml
    .replace(/<[^>]*>/g, '')
    .replace(/&(?:#(\d{1,6})|#x([0-9a-fA-F]{1,5})|([a-z]{2,6}));/g, (whole, dec?: string, hex?: string, name?: string) => {
      if (name) return ENTITIES[name] ?? whole;
      const code = dec ? Number(dec) : parseInt(hex ?? '', 16);
      return code >= 32 && code < 0xd800 ? String.fromCodePoint(code) : ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

const clamp = (text: string): string => (text.length > MAX_TITLE ? `${text.slice(0, MAX_TITLE - 3).trimEnd()}...` : text);

const V = String.raw`\d{1,3}\.\d{1,3}\.\d{1,4}(?:[.-](?:M|RC)\d{1,3})?`;
const RANGE = new RegExp(`^(${V})\\??(?:\\s+to\\s+(${V})\\??|-(\\d{1,3}\\.\\d{1,3}\\.\\d{1,4}))?$`);

// "10.1.24 to 10.1.62", "10.1.62", "7.0.0-7.0.99" or several of them with commas. A line
// that says anything else ("OpenSSL 1.0.1 to ...", "Debian, Ubuntu and ...") is about
// something that is not a Tomcat release, and gives nothing.
export function parseAffects(text: string): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = [];
  for (const part of text.split(',')) {
    const m = RANGE.exec(part.trim());
    if (!m) return [];
    const from = m[1];
    const to = m[2] ?? m[3] ?? from;
    if (!parseVersion(from) || !parseVersion(to)) return [];
    out.push({ from, to });
  }
  return out;
}

const SECTION = /<section name="Fixed in Apache Tomcat ([^"<>]{1,60})"[^>]*>/g;
const ENTRY = /<p>\s*<strong>([^<]{0,1000}(?:<(?!\/strong>)[^<]{0,1000}){0,8})<\/strong>\s*<cve>(CVE-\d{4}-\d{4,})<\/cve>[^<]{0,120}<\/p>/g;
const AFFECTS = /Affects:\s*([^<]{1,200})/;

// The sections "Fixed in Apache Tomcat <version>" of one branch's page, one issue per CVE.
// A section that names no release we can read, an entry whose affected releases we cannot
// read and the "Not a vulnerability in Tomcat" part give nothing.
export function parseTomcatList(xml: string): TomcatIssue[] {
  const issues: TomcatIssue[] = [];
  for (const section of xml.matchAll(SECTION)) {
    const fixed = section[1].split(/\s+and\s+/).map((v) => v.trim());
    if (!fixed.every((v) => parseVersion(v))) continue;
    const end = xml.indexOf('<section ', (section.index ?? 0) + section[0].length);
    const body = xml.slice((section.index ?? 0) + section[0].length, end < 0 ? xml.length : end);
    const entries = [...body.matchAll(ENTRY)];
    entries.forEach((entry, j) => {
      const text = body.slice((entry.index ?? 0) + entry[0].length, entries[j + 1]?.index ?? body.length);
      const affects = parseAffects(plainText(AFFECTS.exec(text)?.[1] ?? ''));
      if (!affects.length) return;
      const heading = plainText(entry[1]);
      const colon = heading.indexOf(': ');
      const impact = colon > 0 ? levelOfWord(heading.slice(0, colon)) : null;
      issues.push({ cve: entry[2], title: clamp(impact ? heading.slice(colon + 2) : heading), impact, fixed, affects });
    });
  }
  return issues;
}

// The release that fixes it for this one: the section's, or among several the one of the
// same minor series.
function fixedFor(issue: TomcatIssue, version: string): string | null {
  const series = version.split('.').slice(0, 2).join('.');
  return issue.fixed.find((v) => v.split('.').slice(0, 2).join('.') === series) ?? issue.fixed[0] ?? null;
}

const affected = (issue: TomcatIssue, version: string): boolean =>
  issue.affects.some(({ from, to }) => (compareTomcat(version, from) ?? -1) >= 0 && (compareTomcat(version, to) ?? 1) <= 0);

// OSV-shaped records for the issues that concern one installed release. The id is the CVE
// itself, so a record OSV has for the same CVE joins it in one finding.
export function tomcatRecords(issues: readonly TomcatIssue[], version: string): VulnRecord[] {
  const major = version.split('.')[0];
  const records: VulnRecord[] = [];
  for (const issue of issues) {
    if (!affected(issue, version)) continue;
    const fixed = fixedFor(issue, version);
    records.push({
      id: issue.cve,
      modified: '',
      aliases: [],
      summary: `Apache Tomcat: ${issue.title}`,
      details: '',
      references: [{ type: 'ADVISORY', url: `https://tomcat.apache.org/security-${major}.html${fixed && issue.fixed.length === 1 ? `#Fixed_in_Apache_Tomcat_${fixed}` : ''}` }],
      affected: [{ ecosystem: 'Bitnami', name: 'tomcat', ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, ...(fixed ? [{ fixed: semverOf(fixed) }] : [])] }] }],
      withdrawn: false,
      rating: issue.impact ? { level: issue.impact, score: null, source: TOMCAT_RATING_SOURCE } : null,
    });
  }
  return records;
}

export class TomcatListError extends Error {}

export interface ListOptions {
  fetch?: typeof fetch;
  base?: string;
  // The clock, replaced in the tests.
  now?: () => number;
}

// One branch's page, kept for a few minutes (the comparison of two tags asks twice).
// Only an answer is kept, never a failure.
const kept = new Map<string, { at: number; issues: Promise<TomcatIssue[]> }>();

export const forgetTomcatList = (): void => kept.clear();

export function loadTomcatList(major: number, signal?: AbortSignal, { fetch: fetchFn = (...args) => fetch(...args), base = TOMCAT_LIST, now = Date.now }: ListOptions = {}): Promise<TomcatIssue[]> {
  const url = `${base}/security-${major}.xml`;
  const hit = kept.get(url);
  if (hit && now() - hit.at < KEEP_MS) return hit.issues;

  const issues = (async () => {
    // A request that hangs must not hold the scan: it gives up after a while.
    const control = new AbortController();
    const timer = setTimeout(() => control.abort(), TIMEOUT_MS);
    const stop = () => control.abort();
    signal?.addEventListener('abort', stop, { once: true });
    try {
      // No referrer and no credentials: the request says nothing about this page.
      const res = await fetchFn(url, { signal: control.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!res.ok) throw new TomcatListError(`The Tomcat project's list answered ${res.status}`);
      const text = await res.text();
      if (text.length > MAX_BYTES) throw new TomcatListError('The Tomcat project\'s list is larger than expected');
      return parseTomcatList(text);
    } catch (err) {
      if (signal?.aborted) throw err;
      throw err instanceof TomcatListError ? err : new TomcatListError('Could not reach the Tomcat project\'s list');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
    }
  })();
  kept.set(url, { at: now(), issues });
  issues.catch(() => { if (kept.get(url)?.issues === issues) kept.delete(url); });
  return issues;
}

// What a scan may ask besides OSV: for the components it applies to, more records.
export interface Supplement {
  // Said to the person when it could not be read: "could not read <label>".
  label: string;
  appliesTo(component: Component): boolean;
  records(component: Component, signal?: AbortSignal): Promise<VulnRecord[]>;
}

export const isTomcatComponent = (component: Pick<Component, 'ecosystem' | 'name'>): boolean => component.ecosystem === 'Bitnami' && component.name === 'tomcat';

// Said under the count of what was checked, when a Tomcat was among it and its list was read.
export const TOMCAT_LIST_NOTE = 'Apache Tomcat is also checked against the Tomcat project\'s own list of vulnerabilities, which is updated the day a CVE is made public.';

export function createTomcatList(options: ListOptions = {}): Supplement {
  return {
    label: 'the Apache Tomcat project\'s list of vulnerabilities',
    appliesTo: isTomcatComponent,
    async records(component, signal) {
      const major = Number(component.version.split('.')[0]);
      if (!Number.isInteger(major)) return [];
      return tomcatRecords(await loadTomcatList(major, signal, options), component.version);
    },
  };
}
