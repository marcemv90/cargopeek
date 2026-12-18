// Checks an inventory against OSV: which records match each component, then
// the records themselves, then the findings. A supplement adds the records of
// another list for the components it covers (Apache Tomcat's own list: OSV is days
// behind it), and a CVE both know is one finding.
import type { Finding } from './findings';
import { buildFindings, sortFindings } from './findings';
import type { Component } from './inventory';
import { loadRecords } from './osv';
import type { OsvClient, VulnRecord, VulnCache } from './osv';
import type { Supplement } from './tomcatsec';

export type ScanProgress = { phase: 'matching' } | { phase: 'details'; done: number; total: number };

export interface ScanResult {
  findings: Finding[];
  // Components asked about, and how many of them have at least one finding.
  checked: number;
  affected: number;
  // Records OSV listed but that could not be read. Their findings are missing.
  unreadable: number;
  // The other lists that could not be read: what they would have added may be missing.
  unavailable: string[];
}

export async function scanComponents(
  components: Component[],
  client: OsvClient,
  cache: VulnCache | null,
  onProgress: (progress: ScanProgress) => void,
  signal?: AbortSignal,
  supplements: readonly Supplement[] = [],
): Promise<ScanResult> {
  onProgress({ phase: 'matching' });
  // The other lists are read while OSV answers. A failure is not the scan's: it is said.
  const unavailable = new Set<string>();
  const extras = components.map(async (component): Promise<VulnRecord[]> => {
    const found: VulnRecord[] = [];
    for (const supplement of supplements) {
      if (!supplement.appliesTo(component)) continue;
      try {
        found.push(...await supplement.records(component, signal));
      } catch (err) {
        if (signal?.aborted) throw err;
        unavailable.add(supplement.label);
      }
    }
    return found;
  });
  // An abort rejects them all, and OSV's own call rejects first: nobody else reads these.
  extras.forEach((promise) => promise.catch(() => {}));
  const hits = await client.queryBatch(components.map(({ ecosystem, name, version }) => ({ ecosystem, name, version })), signal);
  const { records, failed } = await loadRecords(hits.flat(), client, cache, (done, total) => onProgress({ phase: 'details', done, total }), signal);

  const more = await Promise.all(extras);
  const findings: Finding[] = [];
  let affected = 0;
  components.forEach((component, i) => {
    const found = buildFindings(component, [...hits[i].flatMap((hit) => records.get(hit.id) ?? []), ...more[i]]);
    if (found.length) affected++;
    findings.push(...found);
  });
  return { findings: sortFindings(findings), checked: components.length, affected, unreadable: failed.length, unavailable: [...unavailable] };
}
