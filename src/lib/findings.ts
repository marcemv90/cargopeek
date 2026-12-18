// From OSV records to what the tab lists: one finding per vulnerability and
// component, with the version that fixes it.
import type { Component } from './inventory';
import type { VulnRecord } from './osv';
import { rank, worst } from './severity';
import type { Rating } from './severity';
import { compareVersions } from './versions';

export interface Finding {
  // The CVE when the record has one, else the record's own id.
  id: string;
  cve: string | null;
  // Every id the merged records use, CVE and vendor ones.
  ids: string[];
  title: string;
  component: Component;
  // The lowest version above the installed one that fixes it, or null when no fix is known.
  fixedIn: string | null;
  // How serious the advisories say it is: the worst of the records merged into this finding,
  // or null when none of them rates it.
  rating: Rating | null;
  // Pages the records point to, as OSV wrote them. Untrusted: see links.ts.
  advisory: string | null;
  fix: string | null;
}

export const CVE = /^CVE-\d{4}-\d{4,}$/;

// The CVEs a record covers. Most records have one; a distribution advisory
// (a DSA, a USN) often bundles several.
export const cvesOf = (record: VulnRecord): string[] => [...new Set([record.id, ...record.aliases].filter((id) => CVE.test(id)))];

// OSV writes Ubuntu's long-term releases both as "Ubuntu:22.04:LTS" and
// "Ubuntu:22.04". They are the same release.
const sameEcosystem = (a: string, b: string): boolean => a.replace(/:LTS$/, '') === b.replace(/:LTS$/, '');

// PyPI names are compared without case and with "-", "_" and "." alike; NuGet and
// Packagist ones without case.
const sameName = (ecosystem: string, a: string, b: string): boolean => {
  if (ecosystem === 'PyPI') return a.toLowerCase().replace(/[-_.]+/g, '-') === b.toLowerCase().replace(/[-_.]+/g, '-');
  if (ecosystem === 'NuGet' || ecosystem === 'Packagist') return a.toLowerCase() === b.toLowerCase();
  return a === b;
};

// The first version, above the installed one, that an advisory says fixes the
// problem for this component. A project that fixes old branches too lists a
// fix for each, so the nearest one above ours is the one to move to.
export function fixedVersion(record: VulnRecord, component: Component): string | null {
  let best: string | null = null;
  for (const affected of record.affected) {
    if (!sameEcosystem(affected.ecosystem, component.ecosystem) || !sameName(component.ecosystem, affected.name, component.name)) continue;
    for (const range of affected.ranges) {
      // GIT ranges name commits, which say nothing about versions.
      if (range.type !== 'ECOSYSTEM' && range.type !== 'SEMVER') continue;
      for (const { fixed } of range.events) {
        if (!fixed || compareVersions(component.ecosystem, fixed, component.version) <= 0) continue;
        if (best === null || compareVersions(component.ecosystem, fixed, best) < 0) best = fixed;
      }
    }
  }
  return best;
}

const MAX_TITLE = 160;
const clamp = (text: string): string => (text.length > MAX_TITLE ? `${text.slice(0, MAX_TITLE - 3).trimEnd()}...` : text);

// OSV records have a short summary, or only the long description. Then the
// first sentence stands in for it.
export function titleOf(record: VulnRecord): string {
  if (record.summary) return clamp(record.summary);
  const text = record.details.trim().split(/\n\s*\n/)[0].replace(/\s+/g, ' ');
  return clamp(/^.*?[.!?](?=\s|$)/.exec(text)?.[0] ?? text);
}

const firstReference = (records: VulnRecord[], type: string): string | null => {
  for (const record of records) {
    const found = record.references.find((r) => r.type === type);
    if (found) return found.url;
  }
  return null;
};

// The record that is about one CVE alone ("DEBIAN-CVE-2023-1234", "CVE-2023-1234")
// says it best. Advisories that bundle CVEs come last, with titles like
// "vlc - several vulnerabilities".
function specificity(record: VulnRecord, cve: string): number {
  if (record.id === cve || record.id.endsWith(`-${cve}`)) return 0;
  return cvesOf(record).length <= 1 ? 1 : 2;
}

// Records of one component. A distribution and the project often describe the
// same CVE with their own record, so records are merged by CVE, and a record
// that covers several CVEs counts for each of them.
export function buildFindings(component: Component, records: VulnRecord[]): Finding[] {
  const groups = new Map<string, VulnRecord[]>();
  for (const record of records) {
    if (record.withdrawn) continue;
    const cves = cvesOf(record);
    for (const key of cves.length ? cves : [record.id]) groups.set(key, [...(groups.get(key) ?? []), record]);
  }
  const findings: Finding[] = [];
  for (const [id, group] of groups) {
    let fixedIn: string | null = null;
    for (const record of group) {
      const fixed = fixedVersion(record, component);
      if (fixed !== null && (fixedIn === null || compareVersions(component.ecosystem, fixed, fixedIn) < 0)) fixedIn = fixed;
    }
    const ordered = [...group].sort((a, b) => specificity(a, id) - specificity(b, id));
    findings.push({
      id,
      cve: CVE.test(id) ? id : null,
      // Ids of a bundling advisory are left out: they belong to other CVEs.
      ids: [...new Set([id, ...group.flatMap((r) => (cvesOf(r).length > 1 ? [r.id] : [r.id, ...r.aliases]))])],
      title: ordered.map(titleOf).find(Boolean) ?? '',
      component,
      fixedIn,
      rating: worst(group.map((r) => r.rating)),
      advisory: firstReference(ordered, 'ADVISORY'),
      fix: firstReference(ordered, 'FIX'),
    });
  }
  return findings;
}

// Most serious first (those with a higher score first among equals, unrated last), then
// newest CVE first, then by component. Ids that are not CVEs go last.
export function sortFindings(findings: Finding[]): Finding[] {
  const age = (f: Finding) => (f.cve ? Number(f.cve.slice(4, 8)) * 1e8 + Number(f.cve.slice(9)) : -1);
  return [...findings].sort((a, b) => rank(b.rating?.level ?? null) - rank(a.rating?.level ?? null)
    || (b.rating?.score ?? -1) - (a.rating?.score ?? -1)
    || age(b) - age(a) || a.id.localeCompare(b.id) || a.component.name.localeCompare(b.component.name));
}
